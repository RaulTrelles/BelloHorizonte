-- ============================================================================
-- Migración v2.3 (Aditiva / Expand-Only):
-- Control de Asistencia ampliado (Asistió / Justificada / Falta injustificada)
-- con generación automática de multa al marcar Falta injustificada
-- (si la registra Tesorera o Admin, se carga directamente al Estado de Cuenta)
-- ============================================================================

ALTER TABLE public.meetings
    ADD COLUMN IF NOT EXISTS monto_multa_inasistencia numeric(10, 2) NOT NULL DEFAULT 20
        CHECK (monto_multa_inasistencia >= 0);

COMMENT ON COLUMN public.meetings.monto_multa_inasistencia IS 'Monto en S/ de la multa por falta injustificada en esta reunión.';

ALTER TABLE public.meeting_attendance
    ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE public.meeting_attendance
    ADD COLUMN IF NOT EXISTS roster_id uuid REFERENCES public.association_roster(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS estado_asistencia text NOT NULL DEFAULT 'pendiente'
        CHECK (estado_asistencia IN ('pendiente', 'asistio', 'falta_justificada', 'falta_injustificada'));

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.meeting_attendance'::regclass
          AND conname = 'meeting_attendance_subject_check'
    ) THEN
        ALTER TABLE public.meeting_attendance
            ADD CONSTRAINT meeting_attendance_subject_check
            CHECK (user_id IS NOT NULL OR roster_id IS NOT NULL);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_meeting_attendance_meeting_roster
    ON public.meeting_attendance (meeting_id, roster_id)
    WHERE roster_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_fines_meeting_roster
    ON public.attendance_fines (meeting_id, roster_id)
    WHERE roster_id IS NOT NULL;

-- Backfill estado_asistencia en filas previas
UPDATE public.meeting_attendance
SET estado_asistencia = 'asistio'
WHERE asistio = true AND estado_asistencia = 'pendiente';

-- RPC unificada: registra asistencia (socio app o vecino de Padrón) y,
-- si es 'falta_injustificada', genera automáticamente la multa.
-- Regla: si quien registra es Tesorera o Admin -> multa aprobada y cargada
-- directamente a member_charges (Estado de Cuenta del vecino).
CREATE OR REPLACE FUNCTION public.mark_meeting_attendance_and_fine(
    p_meeting_id uuid,
    p_user_id uuid DEFAULT NULL,
    p_roster_id uuid DEFAULT NULL,
    p_estado_asistencia text DEFAULT 'asistio',
    p_monto_multa numeric DEFAULT NULL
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
    v_monto numeric(10, 2);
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

    -- 2. Manejo automático de multa por falta injustificada
    IF p_estado_asistencia = 'falta_injustificada' THEN
        v_monto := COALESCE(NULLIF(p_monto_multa, 0), v_meeting.monto_multa_inasistencia, 20);
        IF v_monto > 0 THEN
            -- Si la registra Tesorera o Admin -> aprobada y cargada directamente al Estado de Cuenta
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
                    'Falta injustificada — ' || v_meeting.titulo,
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
                    'Multa por falta injustificada — ' || v_meeting.titulo,
                    v_monto,
                    (now() + interval '15 days')::date
                )
                ON CONFLICT (fine_id) DO UPDATE
                SET monto_total = EXCLUDED.monto_total,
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
        'charged_directly', v_charged
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.mark_meeting_attendance_and_fine(uuid, uuid, uuid, text, numeric) TO authenticated;
