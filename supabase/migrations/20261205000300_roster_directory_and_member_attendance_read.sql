CREATE OR REPLACE FUNCTION public.get_group_directory(p_group_id uuid)
RETURNS TABLE (
    membership_id uuid,
    user_id uuid,
    nombre text,
    rol text,
    etiqueta_rol text,
    es_directiva boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_today date := (now() AT TIME ZONE 'America/Lima')::date;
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
            board_term.cargo AS board_cargo
        FROM public.association_roster roster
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
            ) AS es_directiva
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
            true AS es_directiva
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
        directory_rows.es_directiva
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

REVOKE ALL ON FUNCTION public.get_group_directory(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_directory(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_meeting_attendance_roster(p_meeting_id uuid)
RETURNS TABLE (
    roster_id uuid,
    nombre text,
    cargo text,
    es_directiva boolean,
    respuesta text,
    estado_asistencia text,
    updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_meeting public.meetings%ROWTYPE;
    v_meeting_date date;
BEGIN
    SELECT * INTO v_meeting
    FROM public.meetings
    WHERE id = p_meeting_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MEETING_NOT_FOUND: La reunión indicada no existe'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_active_member(v_meeting.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo socios activos del grupo pueden consultar la asistencia'
            USING ERRCODE = '42501';
    END IF;

    v_meeting_date := (v_meeting.fecha AT TIME ZONE 'America/Lima')::date;

    RETURN QUERY
    WITH roster_attendance AS (
        SELECT
            roster.id AS roster_id,
            COALESCE(NULLIF(btrim(roster.apellidos_nombres), ''), 'Vecino') AS nombre,
            COALESCE(
                NULLIF(btrim(board_term.cargo), ''),
                CASE COALESCE(
                    NULLIF(member.rol, 'miembro'),
                    roster.rol_asignado,
                    'miembro'
                )
                    WHEN 'admin' THEN 'Administrador'
                    WHEN 'presidente' THEN 'Presidenta'
                    WHEN 'tesorero' THEN 'Tesorera'
                    WHEN 'secretario' THEN 'Secretaria'
                    WHEN 'fiscal' THEN 'Fiscal'
                    WHEN 'vocal' THEN 'Vocal'
                    WHEN 'suplente' THEN 'Suplente'
                    ELSE 'Vecino'
                END
            ) AS cargo,
            (
                NULLIF(btrim(board_term.cargo), '') IS NOT NULL
                OR COALESCE(
                    NULLIF(member.rol, 'miembro'),
                    roster.rol_asignado,
                    'miembro'
                ) IN (
                    'presidente', 'tesorero', 'secretario',
                    'fiscal', 'vocal', 'suplente'
                )
            ) AS es_directiva,
            COALESCE(attendance.respuesta, 'pendiente') AS respuesta,
            COALESCE(
                attendance.estado_asistencia,
                CASE WHEN attendance.asistio THEN 'asistio' ELSE 'pendiente' END
            ) AS estado_asistencia,
            attendance.updated_at
        FROM public.association_roster roster
        LEFT JOIN LATERAL (
            SELECT m.rol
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
              AND bt.fecha_inicio <= v_meeting_date
              AND bt.fecha_fin >= v_meeting_date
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
        LEFT JOIN LATERAL (
            SELECT
                attendance_row.respuesta,
                attendance_row.asistio,
                attendance_row.estado_asistencia,
                attendance_row.updated_at
            FROM public.meeting_attendance attendance_row
            WHERE attendance_row.meeting_id = p_meeting_id
              AND (
                  attendance_row.roster_id = roster.id
                  OR (
                      roster.linked_user_id IS NOT NULL
                      AND attendance_row.user_id = roster.linked_user_id
                  )
              )
            ORDER BY
                (attendance_row.roster_id = roster.id) DESC NULLS LAST,
                attendance_row.updated_at DESC
            LIMIT 1
        ) attendance ON true
        WHERE roster.group_id = v_meeting.group_id
          AND roster.estado = 'activo'
    )
    SELECT
        roster_attendance.roster_id,
        roster_attendance.nombre,
        roster_attendance.cargo,
        roster_attendance.es_directiva,
        roster_attendance.respuesta,
        roster_attendance.estado_asistencia,
        roster_attendance.updated_at
    FROM roster_attendance
    ORDER BY
        roster_attendance.es_directiva DESC,
        CASE
            WHEN roster_attendance.es_directiva THEN
                CASE lower(roster_attendance.cargo)
                    WHEN 'presidente' THEN 1
                    WHEN 'presidenta' THEN 1
                    WHEN 'tesorero' THEN 2
                    WHEN 'tesorera' THEN 2
                    WHEN 'secretario' THEN 3
                    WHEN 'secretaria' THEN 3
                    WHEN 'fiscal' THEN 4
                    WHEN 'vocal' THEN 5
                    WHEN 'suplente' THEN 6
                    ELSE 7
                END
            ELSE 99
        END,
        lower(roster_attendance.nombre);
END;
$$;

REVOKE ALL ON FUNCTION public.get_meeting_attendance_roster(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_meeting_attendance_roster(uuid) TO authenticated;
