-- ============================================================================
-- Migración v2.15 (Fecha de Asociado Desde/Hasta y Cobro Hacia Adelante):
-- 1. Agrega `fecha_desde` (obligatoria, default hoy Lima) y `fecha_hasta`
--    (NULL salvo retiro del vecino) a `public.association_roster`.
-- 2. Actualiza `get_group_directory(uuid)` para devolver `fecha_desde` y
--    `fecha_hasta` tanto en el padrón admin como en el directorio del vecino,
--    manteniendo ocultos `direccion` y `telefono` para perfiles `miembro`.
-- 3. Actualiza `generate_charges_for_concept` y `propose_attendance_fines`
--    para cobrar únicamente hacia adelante (solo a asociados vigentes en la
--    fecha del concepto o reunión: `fecha_desde <= fecha_ref` y
--    `fecha_hasta IS NULL OR fecha_hasta >= fecha_ref`).
-- ============================================================================

ALTER TABLE public.association_roster
    ADD COLUMN IF NOT EXISTS fecha_desde date NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Lima')::date),
    ADD COLUMN IF NOT EXISTS fecha_hasta date DEFAULT NULL;

-- Backfill inicial para registros existentes usando su fecha de creación en Lima
UPDATE public.association_roster
SET fecha_desde = (created_at AT TIME ZONE 'America/Lima')::date
WHERE created_at IS NOT NULL
  AND fecha_desde = ((now() AT TIME ZONE 'America/Lima')::date);

ALTER TABLE public.association_roster
    DROP CONSTRAINT IF EXISTS association_roster_fecha_hasta_check;

ALTER TABLE public.association_roster
    ADD CONSTRAINT association_roster_fecha_hasta_check
    CHECK (fecha_hasta IS NULL OR fecha_hasta >= fecha_desde);

-- ============================================================================
-- Directorio con fechas Desde / Hasta (mantiene privacidad Ley 29733)
-- ============================================================================
DROP FUNCTION IF EXISTS public.get_group_directory(uuid);

CREATE OR REPLACE FUNCTION public.get_group_directory(p_group_id uuid)
RETURNS TABLE (
    membership_id uuid,
    user_id uuid,
    nombre text,
    rol text,
    etiqueta_rol text,
    es_directiva boolean,
    direccion text,
    telefono text,
    fecha_desde date,
    fecha_hasta date
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_today date := (now() AT TIME ZONE 'America/Lima')::date;
    v_can_see_contact boolean := public.can_approve_new_members(p_group_id);
BEGIN
    IF NOT public.is_active_member(p_group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo socios activos del grupo pueden consultar el directorio'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    WITH roster_entries AS (
        SELECT
            COALESCE(member.id, roster.id) AS membership_id,
            CASE
                WHEN member.id IS NOT NULL THEN roster.linked_user_id
                ELSE NULL
            END AS user_id,
            COALESCE(NULLIF(btrim(roster.apellidos_nombres), ''), 'Vecino') AS nombre,
            COALESCE(
                NULLIF(member.rol, 'miembro'),
                roster.rol_asignado,
                'miembro'
            ) AS rol,
            board_term.cargo AS board_cargo,
            CASE
                WHEN v_can_see_contact THEN
                    COALESCE(
                        NULLIF(
                            btrim(
                                concat_ws(
                                    ' ',
                                    CASE WHEN NULLIF(btrim(roster.manzana), '') IS NOT NULL THEN 'Mz. ' || btrim(roster.manzana) END,
                                    CASE WHEN NULLIF(btrim(roster.lote), '') IS NOT NULL THEN 'Lt. ' || btrim(roster.lote) END
                                )
                            ),
                            ''
                        ),
                        NULLIF(btrim(linked_profile.direccion_lote), '')
                    )
                ELSE NULL
            END AS direccion,
            CASE
                WHEN v_can_see_contact THEN
                    COALESCE(
                        NULLIF(btrim(roster.telefono), ''),
                        NULLIF(btrim(linked_profile.telefono), '')
                    )
                ELSE NULL
            END AS telefono,
            roster.fecha_desde,
            roster.fecha_hasta
        FROM public.association_roster roster
        LEFT JOIN public.profiles linked_profile
          ON linked_profile.id = roster.linked_user_id
        LEFT JOIN LATERAL (
            SELECT m.id, m.rol
            FROM public.memberships m
            WHERE m.group_id = roster.group_id
              AND m.user_id = roster.linked_user_id
              AND m.estado = 'activo'
            ORDER BY m.created_at DESC
            LIMIT 1
        ) member ON true
        LEFT JOIN LATERAL (
            SELECT bt.cargo
            FROM public.board_terms bt
            WHERE bt.group_id = roster.group_id
              AND bt.activo = true
              AND bt.fecha_inicio <= v_today
              AND bt.fecha_fin >= v_today
              AND (
                  bt.roster_id = roster.id
                  OR (
                      roster.linked_user_id IS NOT NULL
                      AND bt.user_id = roster.linked_user_id
                  )
              )
            ORDER BY bt.fecha_inicio DESC, bt.created_at DESC
            LIMIT 1
        ) board_term ON true
        WHERE roster.group_id = p_group_id
          AND roster.estado = 'activo'
    ),
    directory_rows AS (
        SELECT
            roster_entries.membership_id,
            roster_entries.user_id,
            roster_entries.nombre,
            roster_entries.rol,
            COALESCE(
                NULLIF(btrim(roster_entries.board_cargo), ''),
                CASE roster_entries.rol
                    WHEN 'admin' THEN 'Administrador'
                    WHEN 'presidente' THEN 'Presidenta'
                    WHEN 'tesorero' THEN 'Tesorera'
                    WHEN 'secretario' THEN 'Secretaria'
                    WHEN 'fiscal' THEN 'Fiscal'
                    WHEN 'vocal' THEN 'Vocal'
                    WHEN 'suplente' THEN 'Suplente'
                    ELSE 'Vecino'
                END
            ) AS etiqueta_rol,
            (
                NULLIF(btrim(roster_entries.board_cargo), '') IS NOT NULL
                OR roster_entries.rol IN (
                    'presidente', 'tesorero', 'secretario',
                    'fiscal', 'vocal', 'suplente'
                )
            ) AS es_directiva,
            roster_entries.direccion,
            roster_entries.telefono,
            roster_entries.fecha_desde,
            roster_entries.fecha_hasta
        FROM roster_entries

        UNION ALL

        SELECT
            member.id AS membership_id,
            member.user_id,
            COALESCE(NULLIF(btrim(profile.nombre), ''), 'Vecino') AS nombre,
            member.rol,
            COALESCE(
                NULLIF(btrim(board_term.cargo), ''),
                CASE member.rol
                    WHEN 'admin' THEN 'Administrador'
                    WHEN 'presidente' THEN 'Presidenta'
                    WHEN 'tesorero' THEN 'Tesorera'
                    WHEN 'secretario' THEN 'Secretaria'
                    WHEN 'fiscal' THEN 'Fiscal'
                    WHEN 'vocal' THEN 'Vocal'
                    WHEN 'suplente' THEN 'Suplente'
                    ELSE 'Vecino'
                END
            ) AS etiqueta_rol,
            true AS es_directiva,
            CASE WHEN v_can_see_contact THEN NULLIF(btrim(profile.direccion_lote), '') ELSE NULL END AS direccion,
            CASE WHEN v_can_see_contact THEN NULLIF(btrim(profile.telefono), '') ELSE NULL END AS telefono,
            (member.created_at AT TIME ZONE 'America/Lima')::date AS fecha_desde,
            NULL::date AS fecha_hasta
        FROM public.memberships member
        JOIN public.profiles profile ON profile.id = member.user_id
        LEFT JOIN LATERAL (
            SELECT bt.cargo
            FROM public.board_terms bt
            WHERE bt.group_id = member.group_id
              AND bt.user_id = member.user_id
              AND bt.activo = true
              AND bt.fecha_inicio <= v_today
              AND bt.fecha_fin >= v_today
            ORDER BY bt.fecha_inicio DESC, bt.created_at DESC
            LIMIT 1
        ) board_term ON true
        WHERE member.group_id = p_group_id
          AND member.estado = 'activo'
          AND (
              member.rol IN (
                  'presidente', 'tesorero', 'secretario',
                  'fiscal', 'vocal', 'suplente'
              )
              OR NULLIF(btrim(board_term.cargo), '') IS NOT NULL
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.association_roster roster
              WHERE roster.group_id = member.group_id
                AND roster.linked_user_id = member.user_id
                AND roster.estado = 'activo'
          )
    )
    SELECT
        directory_rows.membership_id,
        directory_rows.user_id,
        directory_rows.nombre,
        directory_rows.rol,
        directory_rows.etiqueta_rol,
        directory_rows.es_directiva,
        directory_rows.direccion,
        directory_rows.telefono,
        directory_rows.fecha_desde,
        directory_rows.fecha_hasta
    FROM directory_rows
    ORDER BY
        directory_rows.es_directiva DESC,
        CASE
            WHEN directory_rows.es_directiva THEN
                CASE directory_rows.rol
                    WHEN 'presidente' THEN 1
                    WHEN 'tesorero' THEN 2
                    WHEN 'secretario' THEN 3
                    WHEN 'fiscal' THEN 4
                    WHEN 'vocal' THEN 5
                    WHEN 'suplente' THEN 6
                    ELSE 7
                END
            ELSE 99
        END,
        lower(directory_rows.nombre);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_group_directory(uuid) TO authenticated;

-- ============================================================================
-- Cobro hacia adelante: generate_charges_for_concept respeta fecha_desde/hasta
-- ============================================================================
CREATE OR REPLACE FUNCTION public.generate_charges_for_concept(p_fee_concept_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_concept public.fee_concepts%ROWTYPE;
    v_ref_date date;
    v_inserted integer := 0;
    v_count_part integer := 0;
BEGIN
    SELECT * INTO v_concept
    FROM public.fee_concepts
    WHERE id = p_fee_concept_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'CONCEPT_NOT_FOUND: El concepto de cuota no existe'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_group_treasurer_or_admin(v_concept.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN_TREASURER_ONLY: Solo la Tesorera o el Administrador pueden asignar cuotas'
            USING ERRCODE = '42501';
    END IF;

    v_ref_date := COALESCE(
        v_concept.fecha_vencimiento,
        (v_concept.created_at AT TIME ZONE 'America/Lima')::date
    );

    -- 1. Socios activos con cuenta en la app vigentes en la fecha del concepto
    INSERT INTO public.member_charges (
        group_id, user_id, roster_id, tipo_origen, fee_concept_id,
        descripcion, monto_total, fecha_vencimiento
    )
    SELECT
        v_concept.group_id,
        m.user_id,
        r.id,
        'cuota',
        v_concept.id,
        v_concept.titulo,
        v_concept.monto,
        v_concept.fecha_vencimiento
    FROM public.memberships m
    LEFT JOIN public.association_roster r
      ON r.group_id = m.group_id AND r.linked_user_id = m.user_id AND r.estado = 'activo'
    WHERE m.group_id = v_concept.group_id
      AND m.estado = 'activo'
      AND (
          (
              r.id IS NOT NULL
              AND r.fecha_desde <= v_ref_date
              AND (r.fecha_hasta IS NULL OR r.fecha_hasta >= v_ref_date)
          )
          OR (
              r.id IS NULL
              AND (m.created_at AT TIME ZONE 'America/Lima')::date <= v_ref_date
          )
      )
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_count_part = ROW_COUNT;
    v_inserted := v_inserted + v_count_part;

    -- 2. Vecinos del padrón oficial sin cuenta vigentes en la fecha del concepto
    INSERT INTO public.member_charges (
        group_id, user_id, roster_id, tipo_origen, fee_concept_id,
        descripcion, monto_total, fecha_vencimiento
    )
    SELECT
        v_concept.group_id,
        NULL,
        r.id,
        'cuota',
        v_concept.id,
        v_concept.titulo,
        v_concept.monto,
        v_concept.fecha_vencimiento
    FROM public.association_roster r
    WHERE r.group_id = v_concept.group_id
      AND r.estado = 'activo'
      AND r.linked_user_id IS NULL
      AND r.fecha_desde <= v_ref_date
      AND (r.fecha_hasta IS NULL OR r.fecha_hasta >= v_ref_date)
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_count_part = ROW_COUNT;
    v_inserted := v_inserted + v_count_part;

    RETURN v_inserted;
END;
$$;

-- ============================================================================
-- Multas por inasistencia hacia adelante: propose_attendance_fines
-- ============================================================================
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
      AND (
          (
              r.id IS NOT NULL
              AND r.fecha_desde <= v_meeting_date
              AND (r.fecha_hasta IS NULL OR r.fecha_hasta >= v_meeting_date)
          )
          OR (
              r.id IS NULL
              AND (m.created_at AT TIME ZONE 'America/Lima')::date <= v_meeting_date
          )
      )
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    RETURN v_inserted;
END;
$$;
