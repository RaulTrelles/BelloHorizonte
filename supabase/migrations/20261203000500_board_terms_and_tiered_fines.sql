-- ============================================================================
-- Migración v2.5 (Aditiva / Expand-Only):
-- - Períodos de Junta Directiva por rango de fechas (board_terms, ej. 3 años)
-- - Multas diferenciadas por inasistencia según fecha de reunión:
--     * Dirigentes con mandato vigente en la fecha de la reunión: S/ 50.00
--     * Resto de vecinos: S/ 30.00
-- ============================================================================

-- 1. Tabla de mandatos / períodos de Junta Directiva
CREATE TABLE IF NOT EXISTS public.board_terms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    roster_id uuid REFERENCES public.association_roster(id) ON DELETE SET NULL,
    cargo text NOT NULL CHECK (length(btrim(cargo)) > 0),
    fecha_inicio date NOT NULL,
    fecha_fin date NOT NULL,
    activo boolean NOT NULL DEFAULT true,
    notas text,
    created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT board_terms_dates_check CHECK (fecha_fin >= fecha_inicio),
    CONSTRAINT board_terms_subject_check CHECK (user_id IS NOT NULL OR roster_id IS NOT NULL)
);

COMMENT ON TABLE public.board_terms IS 'Periodos de gestión de la Junta Directiva (ej. 3 años). Define quién paga multa de Dirigente (S/ 50) en cada fecha de reunión.';

CREATE INDEX IF NOT EXISTS idx_board_terms_group_dates
    ON public.board_terms (group_id, activo, fecha_inicio, fecha_fin);

CREATE INDEX IF NOT EXISTS idx_board_terms_user
    ON public.board_terms (user_id)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_board_terms_roster
    ON public.board_terms (roster_id)
    WHERE roster_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_board_terms_updated_at ON public.board_terms;
CREATE TRIGGER trg_board_terms_updated_at
    BEFORE UPDATE ON public.board_terms
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.board_terms ENABLE ROW LEVEL SECURITY;

-- Lectura transparente para todos los miembros activos del grupo
DROP POLICY IF EXISTS board_terms_select_members ON public.board_terms;
CREATE POLICY board_terms_select_members
    ON public.board_terms
    FOR SELECT
    TO authenticated
    USING (public.is_active_member(group_id));

-- Escritura exclusiva para Admin y Presidenta
DROP POLICY IF EXISTS board_terms_manage_president_admin ON public.board_terms;
CREATE POLICY board_terms_manage_president_admin
    ON public.board_terms
    FOR ALL
    TO authenticated
    USING (public.is_group_president_or_admin(group_id))
    WITH CHECK (public.is_group_president_or_admin(group_id));

-- 2. Montos diferenciados en meetings (Dirigente S/ 50, Vecino S/ 30)
ALTER TABLE public.meetings
    ADD COLUMN IF NOT EXISTS monto_multa_dirigente numeric(10, 2) NOT NULL DEFAULT 50
        CHECK (monto_multa_dirigente >= 0),
    ADD COLUMN IF NOT EXISTS monto_multa_vecino numeric(10, 2) NOT NULL DEFAULT 30
        CHECK (monto_multa_vecino >= 0);

ALTER TABLE public.meetings
    ALTER COLUMN monto_multa_inasistencia SET DEFAULT 30;

COMMENT ON COLUMN public.meetings.monto_multa_dirigente IS 'Monto en S/ de multa por falta injustificada para dirigentes con mandato vigente (default 50).';
COMMENT ON COLUMN public.meetings.monto_multa_vecino IS 'Monto en S/ de multa por falta injustificada para vecinos generales (default 30).';

-- 3. Helper: determina si un vecino (user_id o roster_id) es dirigente vigente en una fecha dada
CREATE OR REPLACE FUNCTION public.get_active_board_term_cargo(
    p_group_id uuid,
    p_user_id uuid,
    p_roster_id uuid,
    p_date date
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_cargo text;
BEGIN
    SELECT bt.cargo INTO v_cargo
    FROM public.board_terms bt
    WHERE bt.group_id = p_group_id
      AND bt.activo = true
      AND p_date BETWEEN bt.fecha_inicio AND bt.fecha_fin
      AND (
          (p_user_id IS NOT NULL AND bt.user_id = p_user_id)
          OR (p_roster_id IS NOT NULL AND bt.roster_id = p_roster_id)
      )
    ORDER BY bt.fecha_inicio DESC
    LIMIT 1;

    RETURN v_cargo;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_active_board_term_cargo(uuid, uuid, uuid, date) TO authenticated;

-- 4. Actualizar approve_member_and_link_roster para vincular también board_terms del padrón
CREATE OR REPLACE FUNCTION public.approve_member_and_link_roster(
    p_membership_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_m public.memberships%ROWTYPE;
    v_profile public.profiles%ROWTYPE;
    v_roster public.association_roster%ROWTYPE;
    v_auth_email text;
    v_linked boolean := false;
    v_charges_transferred integer := 0;
BEGIN
    SELECT * INTO v_m
    FROM public.memberships
    WHERE id = p_membership_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND: La solicitud no existe'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.can_approve_new_members(v_m.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo Presidenta, Tesorera, Fiscal, Vocal o Administrador pueden aprobar vecinos'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_profile FROM public.profiles WHERE id = v_m.user_id;
    SELECT email INTO v_auth_email FROM auth.users WHERE id = v_m.user_id;

    UPDATE public.memberships
    SET estado = 'activo',
        aprobado_por = v_actor,
        retirado_at = NULL,
        retirado_por = NULL,
        motivo_retiro = NULL
    WHERE id = v_m.id
    RETURNING * INTO v_m;

    IF v_profile.dni IS NOT NULL AND btrim(v_profile.dni) <> '' THEN
        SELECT * INTO v_roster
        FROM public.association_roster
        WHERE group_id = v_m.group_id
          AND btrim(dni) = btrim(v_profile.dni)
          AND estado = 'activo'
          AND (linked_user_id IS NULL OR linked_user_id = v_m.user_id)
        FOR UPDATE;

        IF FOUND THEN
            UPDATE public.association_roster
            SET linked_user_id = v_m.user_id,
                linked_at = now(),
                telefono = COALESCE(NULLIF(btrim(telefono), ''), v_profile.telefono),
                correo = COALESCE(NULLIF(btrim(correo), ''), v_auth_email)
            WHERE id = v_roster.id;

            UPDATE public.profiles
            SET direccion_lote = COALESCE(
                NULLIF(btrim(direccion_lote), ''),
                NULLIF(btrim(concat_ws(' ', 'Mz.', v_roster.manzana, 'Lt.', v_roster.lote)), '')
            )
            WHERE id = v_m.user_id;

            IF v_roster.rol_asignado <> 'miembro' AND v_m.rol = 'miembro' THEN
                UPDATE public.memberships
                SET rol = v_roster.rol_asignado
                WHERE id = v_m.id;
            END IF;

            UPDATE public.member_charges
            SET user_id = v_m.user_id
            WHERE roster_id = v_roster.id AND user_id IS NULL;
            GET DIAGNOSTICS v_charges_transferred = ROW_COUNT;

            UPDATE public.attendance_fines
            SET user_id = v_m.user_id
            WHERE roster_id = v_roster.id AND user_id IS NULL;

            UPDATE public.meeting_attendance
            SET user_id = v_m.user_id
            WHERE roster_id = v_roster.id AND user_id IS NULL;

            UPDATE public.board_terms
            SET user_id = v_m.user_id
            WHERE roster_id = v_roster.id AND user_id IS NULL;

            v_linked := true;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'membership_id', v_m.id,
        'estado', 'activo',
        'linked_to_roster', v_linked,
        'charges_transferred', v_charges_transferred
    );
END;
$$;

-- 5. Actualizar RPC mark_meeting_attendance_and_fine con cálculo automático Dirigente (S/ 50) vs Vecino (S/ 30)
DROP FUNCTION IF EXISTS public.mark_meeting_attendance_and_fine(uuid, uuid, uuid, text, numeric);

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

    -- Resolver vínculo cruzado user_id <-> roster_id si existe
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

    -- Fecha de la reunión en hora de Perú (America/Lima)
    v_meeting_date := (v_meeting.fecha AT TIME ZONE 'America/Lima')::date;
    v_board_cargo := public.get_active_board_term_cargo(
        v_meeting.group_id, v_user_id, v_roster_id, v_meeting_date
    );

    -- 2. Manejo automático de multa diferenciada por falta injustificada
    IF p_estado_asistencia = 'falta_injustificada' THEN
        IF v_board_cargo IS NOT NULL THEN
            v_monto := COALESCE(
                NULLIF(p_monto_dirigente, 0),
                v_meeting.monto_multa_dirigente,
                50
            );
            v_etiqueta_tipo := 'Dirigente - ' || v_board_cargo;
        ELSE
            v_monto := COALESCE(
                NULLIF(p_monto_vecino, 0),
                NULLIF(p_monto_multa, 0),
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
        -- Si se corrige a Asistió o Falta justificada, anular multa no pagada si existía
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

GRANT EXECUTE ON FUNCTION public.mark_meeting_attendance_and_fine(uuid, uuid, uuid, text, numeric, numeric, numeric) TO authenticated;

-- 6. Actualizar propose_attendance_fines para soportar montos diferenciados (Dirigente S/ 50, Vecino S/ 30)
DROP FUNCTION IF EXISTS public.propose_attendance_fines(uuid, numeric, text);

CREATE OR REPLACE FUNCTION public.propose_attendance_fines(
    p_meeting_id uuid,
    p_monto numeric DEFAULT 30,
    p_motivo text DEFAULT 'Inasistencia a reunión convocada',
    p_monto_dirigente numeric DEFAULT 50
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

    IF p_monto IS NULL OR p_monto <= 0 OR p_monto_dirigente IS NULL OR p_monto_dirigente <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT: Los montos de multa deben ser mayores a 0'
            USING ERRCODE = '22023';
    END IF;

    v_meeting_date := (v_meeting.fecha AT TIME ZONE 'America/Lima')::date;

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
            THEN p_monto_dirigente
            ELSE p_monto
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

GRANT EXECUTE ON FUNCTION public.propose_attendance_fines(uuid, numeric, text, numeric) TO authenticated;
