-- ============================================================================
-- Migración v2.14 (Privacidad Ley 29733 en Directorio):
-- - Para vecinos comunes (`miembro`), `get_group_directory` devuelve NULL en
--   `direccion` y `telefono` (solo Nombre y Cargo).
-- - Para Directiva autorizada (`admin`, `presidente`, `tesorero`, `fiscal`, `vocal`),
--   devuelve Dirección (Mz./Lt.) y Celular de contacto.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_group_directory(p_group_id uuid)
RETURNS TABLE (
    membership_id uuid,
    user_id uuid,
    nombre text,
    rol text,
    etiqueta_rol text,
    es_directiva boolean,
    direccion text,
    telefono text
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
            END AS telefono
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
            roster_entries.telefono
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
            CASE WHEN v_can_see_contact THEN NULLIF(btrim(profile.telefono), '') ELSE NULL END AS telefono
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
        directory_rows.telefono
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
