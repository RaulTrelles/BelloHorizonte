-- ============================================================================
-- Migración v2.6 (Aditiva / Expand-Only):
-- - Tarifario Histórico Parametrizable de Multas por Acuerdos de Asamblea
--   (fine_rate_schedules): montos por tramo de fechas para Dirigente y Vecino
-- - Resolución automática de tarifa según la fecha de la reunión
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.fine_rate_schedules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    vigente_desde date NOT NULL,
    vigente_hasta date,
    monto_dirigente numeric(10, 2) NOT NULL CHECK (monto_dirigente >= 0),
    monto_vecino numeric(10, 2) NOT NULL CHECK (monto_vecino >= 0),
    acuerdo_referencia text,
    activo boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fine_rate_schedules_dates_check CHECK (
        vigente_hasta IS NULL OR vigente_hasta >= vigente_desde
    )
);

COMMENT ON TABLE public.fine_rate_schedules IS 'Histórico parametrizable de montos de multa por inasistencia (Dirigente vs Vecino) según acuerdos de la Junta de Vecinos por tramo de fechas.';

CREATE INDEX IF NOT EXISTS idx_fine_rate_schedules_group_dates
    ON public.fine_rate_schedules (group_id, activo, vigente_desde DESC, vigente_hasta);

DROP TRIGGER IF EXISTS trg_fine_rate_schedules_updated_at ON public.fine_rate_schedules;
CREATE TRIGGER trg_fine_rate_schedules_updated_at
    BEFORE UPDATE ON public.fine_rate_schedules
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.fine_rate_schedules ENABLE ROW LEVEL SECURITY;

-- Lectura transparente para todos los miembros activos del grupo
DROP POLICY IF EXISTS fine_rate_schedules_select_members ON public.fine_rate_schedules;
CREATE POLICY fine_rate_schedules_select_members
    ON public.fine_rate_schedules
    FOR SELECT
    TO authenticated
    USING (public.is_active_member(group_id));

-- Gestión exclusiva para Admin, Presidenta y Tesorera
DROP POLICY IF EXISTS fine_rate_schedules_manage_board ON public.fine_rate_schedules;
CREATE POLICY fine_rate_schedules_manage_board
    ON public.fine_rate_schedules
    FOR ALL
    TO authenticated
    USING (
        public.is_group_president_or_admin(group_id)
        OR public.is_group_treasurer_or_admin(group_id)
    )
    WITH CHECK (
        public.is_group_president_or_admin(group_id)
        OR public.is_group_treasurer_or_admin(group_id)
    );

-- Semilla inicial para grupos existentes que aún no tengan tramo configurado
INSERT INTO public.fine_rate_schedules (
    group_id, vigente_desde, vigente_hasta, monto_dirigente, monto_vecino, acuerdo_referencia, activo
)
SELECT
    g.id,
    DATE '2026-01-01',
    NULL,
    50.00,
    30.00,
    'Tarifario base vigente — Acuerdo de Junta de Vecinos (Dirigente S/ 50, Vecino S/ 30)',
    true
FROM public.groups g
WHERE NOT EXISTS (
    SELECT 1 FROM public.fine_rate_schedules fr WHERE fr.group_id = g.id
);

-- Helper: devuelve la tarifa vigente para un grupo en una fecha dada
CREATE OR REPLACE FUNCTION public.get_active_fine_rates(
    p_group_id uuid,
    p_date date
)
RETURNS TABLE (
    schedule_id uuid,
    monto_dirigente numeric,
    monto_vecino numeric,
    acuerdo_referencia text,
    vigente_desde date,
    vigente_hasta date
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    SELECT
        fr.id,
        fr.monto_dirigente,
        fr.monto_vecino,
        fr.acuerdo_referencia,
        fr.vigente_desde,
        fr.vigente_hasta
    FROM public.fine_rate_schedules fr
    WHERE fr.group_id = p_group_id
      AND fr.activo = true
      AND fr.vigente_desde <= p_date
      AND (fr.vigente_hasta IS NULL OR fr.vigente_hasta >= p_date)
    ORDER BY fr.vigente_desde DESC, fr.created_at DESC
    LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_active_fine_rates(uuid, date) TO authenticated;

-- Actualizar mark_meeting_attendance_and_fine para resolver automáticamente
-- desde fine_rate_schedules si no se pasa un monto explícito (o usando el tramo vigente en la fecha de la reunión)
CREATE OR REPLACE FUNCTION public.mark_meeting_attendance_and_fine(
    p_meeting_id uuid,
    p_user_id uuid DEFAULT NULL,
    p_roster_id uuid DEFAULT NULL,
    p_estado_asistencia text DEFAULT 'asistio',
    p_monto_multa numeric DEFAULT NULL,
    p_monto_dirigente numeric DEFAULT NULL,
    p_monto_vecino numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_meeting public.meetings%ROWTYPE;
    v_actor_role text;
    v_user_id uuid := p_user_id;
    v_roster_id uuid := p_roster_id;
    v_asistio boolean := (p_estado_asistencia = 'asistio');
    v_meeting_date date;
    v_board_cargo text;
    v_sched_dirigente numeric(10, 2);
    v_sched_vecino numeric(10, 2);
    v_monto numeric(10, 2);
    v_etiqueta_tipo text;
    v_att_id uuid;
    v_fine_id uuid;
    v_fine_status text := NULL;
    v_charged boolean := false;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión'
            USING ERRCODE = '28000';
    END IF;

    IF p_estado_asistencia NOT IN ('pendiente', 'asistio', 'falta_justificada', 'falta_injustificada') THEN
        RAISE EXCEPTION 'INVALID_ATTENDANCE_STATUS: Estado inválido (%).', p_estado_asistencia
            USING ERRCODE = '22023';
    END IF;

    IF v_user_id IS NULL AND v_roster_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_SUBJECT: Debes indicar user_id o roster_id'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_meeting
    FROM public.meetings
    WHERE id = p_meeting_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MEETING_NOT_FOUND: La reunión indicada no existe'
            USING ERRCODE = 'P0002';
    END IF;

    SELECT m.rol INTO v_actor_role
    FROM public.memberships m
    WHERE m.group_id = v_meeting.group_id
      AND m.user_id = v_actor
      AND m.estado = 'activo';

    IF v_actor_role NOT IN ('admin', 'presidente', 'tesorero', 'secretario') THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo la directiva puede registrar asistencia y multas'
            USING ERRCODE = '42501';
    END IF;

    -- Resolver vínculo cruzado user_id <-> roster_id
    IF v_roster_id IS NOT NULL AND v_user_id IS NULL THEN
        SELECT r.linked_user_id INTO v_user_id
        FROM public.association_roster r
        WHERE r.id = v_roster_id AND r.group_id = v_meeting.group_id;
    ELSIF v_user_id IS NOT NULL AND v_roster_id IS NULL THEN
        SELECT r.id INTO v_roster_id
        FROM public.association_roster r
        WHERE r.group_id = v_meeting.group_id
          AND r.linked_user_id = v_user_id
          AND r.estado = 'activo'
        LIMIT 1;
    END IF;

    -- 1. Upsert en meeting_attendance
    SELECT id INTO v_att_id
    FROM public.meeting_attendance
    WHERE meeting_id = p_meeting_id
      AND (
          (v_user_id IS NOT NULL AND user_id = v_user_id)
          OR (v_roster_id IS NOT NULL AND roster_id = v_roster_id)
      )
    LIMIT 1;

    IF v_att_id IS NOT NULL THEN
        UPDATE public.meeting_attendance
        SET asistio = v_asistio,
            estado_asistencia = p_estado_asistencia,
            user_id = COALESCE(user_id, v_user_id),
            roster_id = COALESCE(roster_id, v_roster_id),
            updated_at = now()
        WHERE id = v_att_id;
    ELSE
        INSERT INTO public.meeting_attendance (
            meeting_id, user_id, roster_id, respuesta, asistio, estado_asistencia
        )
        VALUES (
            p_meeting_id, v_user_id, v_roster_id, 'pendiente', v_asistio, p_estado_asistencia
        )
        RETURNING id INTO v_att_id;
    END IF;

    -- Fecha de la reunión (America/Lima) -> resolver cargo directivo y tarifario vigente en esa fecha
    v_meeting_date := (v_meeting.fecha AT TIME ZONE 'America/Lima')::date;
    v_board_cargo := public.get_active_board_term_cargo(
        v_meeting.group_id, v_user_id, v_roster_id, v_meeting_date
    );

    SELECT r.monto_dirigente, r.monto_vecino
    INTO v_sched_dirigente, v_sched_vecino
    FROM public.get_active_fine_rates(v_meeting.group_id, v_meeting_date) r;

    -- 2. Manejo automático de multa por falta injustificada
    IF p_estado_asistencia = 'falta_injustificada' THEN
        IF v_board_cargo IS NOT NULL THEN
            v_monto := COALESCE(
                NULLIF(p_monto_dirigente, 0),
                v_sched_dirigente,
                v_meeting.monto_multa_dirigente,
                50
            );
            v_etiqueta_tipo := 'Dirigente - ' || v_board_cargo;
        ELSE
            v_monto := COALESCE(
                NULLIF(p_monto_vecino, 0),
                NULLIF(p_monto_multa, 0),
                v_sched_vecino,
                v_meeting.monto_multa_vecino,
                30
            );
            v_etiqueta_tipo := 'Vecino';
        END IF;

        IF v_monto > 0 THEN
            v_fine_status := CASE
                WHEN v_actor_role IN ('tesorero', 'admin') THEN 'aprobada'
                ELSE 'propuesta'
            END;

            SELECT id INTO v_fine_id
            FROM public.attendance_fines
            WHERE meeting_id = p_meeting_id
              AND (
                  (v_user_id IS NOT NULL AND user_id = v_user_id)
                  OR (v_roster_id IS NOT NULL AND roster_id = v_roster_id)
              )
            LIMIT 1;

            IF v_fine_id IS NOT NULL THEN
                UPDATE public.attendance_fines
                SET monto = v_monto,
                    motivo = 'Falta injustificada (' || v_etiqueta_tipo || ') — ' || v_meeting.titulo,
                    estado = v_fine_status,
                    propuesta_por = COALESCE(propuesta_por, v_actor),
                    aprobada_por = CASE WHEN v_fine_status = 'aprobada' THEN v_actor ELSE aprobada_por END,
                    aprobada_at = CASE WHEN v_fine_status = 'aprobada' THEN now() ELSE aprobada_at END
                WHERE id = v_fine_id;
            ELSE
                INSERT INTO public.attendance_fines (
                    group_id, meeting_id, user_id, roster_id, monto, motivo, estado,
                    propuesta_por, aprobada_por, aprobada_at
                )
                VALUES (
                    v_meeting.group_id, p_meeting_id, v_user_id, v_roster_id, v_monto,
                    'Falta injustificada (' || v_etiqueta_tipo || ') — ' || v_meeting.titulo,
                    v_fine_status,
                    v_actor,
                    CASE WHEN v_fine_status = 'aprobada' THEN v_actor ELSE NULL END,
                    CASE WHEN v_fine_status = 'aprobada' THEN now() ELSE NULL END
                )
                RETURNING id INTO v_fine_id;
            END IF;

            IF v_fine_status = 'aprobada' THEN
                INSERT INTO public.member_charges (
                    group_id, user_id, roster_id, tipo_origen, fine_id,
                    descripcion, monto_total, fecha_vencimiento
                )
                VALUES (
                    v_meeting.group_id,
                    v_user_id,
                    v_roster_id,
                    'multa',
                    v_fine_id,
                    'Multa falta injustificada (' || v_etiqueta_tipo || ') — ' || v_meeting.titulo,
                    v_monto,
                    (now() + interval '15 days')::date
                )
                ON CONFLICT (fine_id) DO UPDATE
                SET descripcion = EXCLUDED.descripcion,
                    monto_total = EXCLUDED.monto_total,
                    estado = CASE WHEN public.member_charges.monto_pagado >= EXCLUDED.monto_total THEN 'pagado' ELSE 'pendiente' END;

                v_charged := true;
            END IF;
        END IF;
    ELSE
        UPDATE public.attendance_fines
        SET estado = 'exonerada',
            observacion_revision = 'Actualizado desde asistencia: ' || p_estado_asistencia
        WHERE meeting_id = p_meeting_id
          AND estado IN ('propuesta', 'aprobada')
          AND (
              (v_user_id IS NOT NULL AND user_id = v_user_id)
              OR (v_roster_id IS NOT NULL AND roster_id = v_roster_id)
          );

        UPDATE public.member_charges mc
        SET estado = 'anulado'
        FROM public.attendance_fines af
        WHERE mc.fine_id = af.id
          AND af.meeting_id = p_meeting_id
          AND mc.monto_pagado = 0
          AND (
              (v_user_id IS NOT NULL AND af.user_id = v_user_id)
              OR (v_roster_id IS NOT NULL AND af.roster_id = v_roster_id)
          );
    END IF;

    RETURN jsonb_build_object(
        'attendance_id', v_att_id,
        'estado_asistencia', p_estado_asistencia,
        'fine_id', v_fine_id,
        'fine_status', v_fine_status,
        'charged_directly', v_charged,
        'monto_aplicado', v_monto,
        'es_dirigente', (v_board_cargo IS NOT NULL),
        'cargo_dirigente', v_board_cargo
    );
END;
$$;

-- Actualizar propose_attendance_fines para usar fine_rate_schedules por defecto según fecha de reunión
CREATE OR REPLACE FUNCTION public.propose_attendance_fines(
    p_meeting_id uuid,
    p_monto numeric DEFAULT NULL,
    p_motivo text DEFAULT 'Inasistencia a reunión convocada',
    p_monto_dirigente numeric DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_meeting public.meetings%ROWTYPE;
    v_meeting_date date;
    v_sched_dirigente numeric(10, 2);
    v_sched_vecino numeric(10, 2);
    v_final_dirigente numeric(10, 2);
    v_final_vecino numeric(10, 2);
    v_inserted integer := 0;
BEGIN
    SELECT * INTO v_meeting
    FROM public.meetings
    WHERE id = p_meeting_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MEETING_NOT_FOUND: La reunión indicada no existe'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_group_treasurer_or_admin(v_meeting.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN_TREASURER_ONLY: Solo la Tesorera o el Administrador pueden proponer multas por inasistencia'
            USING ERRCODE = '42501';
    END IF;

    v_meeting_date := (v_meeting.fecha AT TIME ZONE 'America/Lima')::date;

    SELECT r.monto_dirigente, r.monto_vecino
    INTO v_sched_dirigente, v_sched_vecino
    FROM public.get_active_fine_rates(v_meeting.group_id, v_meeting_date) r;

    v_final_dirigente := COALESCE(NULLIF(p_monto_dirigente, 0), v_sched_dirigente, 50);
    v_final_vecino := COALESCE(NULLIF(p_monto, 0), v_sched_vecino, 30);

    IF v_final_vecino <= 0 OR v_final_dirigente <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT: Los montos de multa deben ser mayores a 0'
            USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.attendance_fines (
        group_id, meeting_id, user_id, roster_id, monto, motivo, estado, propuesta_por
    )
    SELECT
        v_meeting.group_id,
        v_meeting.id,
        m.user_id,
        r.id,
        CASE
            WHEN public.get_active_board_term_cargo(v_meeting.group_id, m.user_id, r.id, v_meeting_date) IS NOT NULL
            THEN v_final_dirigente
            ELSE v_final_vecino
        END,
        COALESCE(NULLIF(btrim(p_motivo), ''), 'Inasistencia a reunión: ' || v_meeting.titulo)
          || CASE
                WHEN public.get_active_board_term_cargo(v_meeting.group_id, m.user_id, r.id, v_meeting_date) IS NOT NULL
                THEN ' (Dirigente - ' || public.get_active_board_term_cargo(v_meeting.group_id, m.user_id, r.id, v_meeting_date) || ')'
                ELSE ' (Vecino)'
             END,
        'propuesta',
        v_actor
    FROM public.memberships m
    LEFT JOIN public.meeting_attendance ma
      ON ma.meeting_id = v_meeting.id AND ma.user_id = m.user_id
    LEFT JOIN public.association_roster r
      ON r.group_id = m.group_id AND r.linked_user_id = m.user_id AND r.estado = 'activo'
    WHERE m.group_id = v_meeting.group_id
      AND m.estado = 'activo'
      AND COALESCE(ma.asistio, false) = false
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    RETURN v_inserted;
END;
$$;
