-- ============================================================================
-- Migración v2.7 (Seguridad y Privacidad — Ley 29733):
-- - RLS en meeting_attendance: cada vecino SOLO ve sus propias asistencias/faltas.
-- - Solo Admin, Presidenta y Tesorera ven la lista completa y pueden editar
--   la asistencia de las reuniones.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.can_manage_meeting_attendance(p_group_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.group_id = p_group_id
          AND m.user_id = auth.uid()
          AND m.estado = 'activo'
          AND m.rol IN ('admin', 'presidente', 'tesorero')
    );
$$;

GRANT EXECUTE ON FUNCTION public.can_manage_meeting_attendance(uuid) TO authenticated;

-- Reemplazar política SELECT de meeting_attendance para garantizar privacidad por vecino
DO $$
DECLARE
    v_pol text;
BEGIN
    FOR v_pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'meeting_attendance'
          AND cmd = 'SELECT'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.meeting_attendance', v_pol);
    END LOOP;
END $$;

CREATE POLICY meeting_attendance_select_own_or_board
    ON public.meeting_attendance
    FOR SELECT
    TO authenticated
    USING (
        user_id = auth.uid()
        OR EXISTS (
            SELECT 1
            FROM public.association_roster r
            WHERE r.id = meeting_attendance.roster_id
              AND r.linked_user_id = auth.uid()
        )
        OR EXISTS (
            SELECT 1
            FROM public.meetings mtg
            WHERE mtg.id = meeting_attendance.meeting_id
              AND public.can_manage_meeting_attendance(mtg.group_id)
        )
    );

-- Restringir mark_meeting_attendance_and_fine EXCLUSIVAMENTE a admin, presidente y tesorero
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

    IF v_actor_role NOT IN ('admin', 'presidente', 'tesorero') THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo la Presidenta, Tesorera o Administrador pueden editar la asistencia de las reuniones'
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

    -- Fecha de la reunión (America/Lima) -> resolver cargo directivo y tarifario vigente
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
