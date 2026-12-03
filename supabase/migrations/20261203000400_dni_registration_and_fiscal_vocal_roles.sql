-- ============================================================================
-- Migración v2.4 (Aditiva / Expand-Only):
-- - Roles adicionales: 'fiscal' y 'vocal'
-- - Columna dni en public.profiles (protegida por Ley 29733)
-- - Registro con DNI + celular + correo -> solicitud pendiente
-- - Aprobación de nuevos vecinos por: admin, presidente, tesorero, fiscal, vocal
--   con vinculación automática al Padrón Oficial (association_roster) y
--   transferencia de cargos/cuotas/multas/asistencia al aprobarse
-- ============================================================================

-- 1. Ampliar CHECK de roles en memberships y association_roster (8 roles)
DO $$
DECLARE
    v_con text;
BEGIN
    FOR v_con IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.memberships'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%rol%'
    LOOP
        EXECUTE format('ALTER TABLE public.memberships DROP CONSTRAINT %I', v_con);
    END LOOP;

    ALTER TABLE public.memberships
        ADD CONSTRAINT memberships_rol_check
        CHECK (rol IN ('admin', 'presidente', 'tesorero', 'secretario', 'fiscal', 'vocal', 'suplente', 'miembro'));

    FOR v_con IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.association_roster'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%rol_asignado%'
    LOOP
        EXECUTE format('ALTER TABLE public.association_roster DROP CONSTRAINT %I', v_con);
    END LOOP;

    ALTER TABLE public.association_roster
        ADD CONSTRAINT association_roster_rol_asignado_check
        CHECK (rol_asignado IN ('admin', 'presidente', 'tesorero', 'secretario', 'fiscal', 'vocal', 'suplente', 'miembro'));
END $$;

-- 2. Columna DNI en public.profiles (nunca expuesta en get_group_directory)
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS dni text;

COMMENT ON COLUMN public.profiles.dni IS 'DNI de 8 dígitos del vecino para vinculación con Padrón Oficial (privado, Ley 29733).';

-- 3. Helper de roles que pueden aprobar nuevos vecinos:
--    Admin, Presidenta, Tesorera, Fiscal y Vocal
CREATE OR REPLACE FUNCTION public.can_approve_new_members(p_group_id uuid)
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
          AND m.rol IN ('admin', 'presidente', 'tesorero', 'fiscal', 'vocal')
    );
$$;

-- Actualizar helpers generales para reconocer fiscal y vocal
CREATE OR REPLACE FUNCTION public.is_group_board_or_admin(p_group_id uuid)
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
          AND m.rol IN ('admin', 'presidente', 'tesorero', 'secretario', 'fiscal', 'vocal', 'suplente')
    );
$$;

CREATE OR REPLACE FUNCTION public.can_view_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        p_profile_id = auth.uid()
        OR EXISTS (
            SELECT 1
            FROM public.memberships my_m
            JOIN public.memberships target_m
              ON target_m.group_id = my_m.group_id
            WHERE my_m.user_id = auth.uid()
              AND my_m.estado = 'activo'
              AND my_m.rol IN ('admin', 'presidente', 'tesorero', 'fiscal', 'vocal')
              AND target_m.user_id = p_profile_id
        );
$$;

-- Permitir a aprobadores ver solicitudes de membresía y el padrón para verificar DNI
DROP POLICY IF EXISTS memberships_select_president ON public.memberships;
CREATE POLICY memberships_select_president
    ON public.memberships
    FOR SELECT
    TO authenticated
    USING (public.can_approve_new_members(group_id));

DROP POLICY IF EXISTS roster_select_board ON public.association_roster;
CREATE POLICY roster_select_board
    ON public.association_roster
    FOR SELECT
    TO authenticated
    USING (
        public.can_approve_new_members(group_id)
        OR linked_user_id = auth.uid()
    );

-- Actualizar etiquetas del Directorio Público (Nombre + Cargo/Vecino — sin DNI ni teléfono)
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
BEGIN
    IF NOT public.is_active_member(p_group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo socios activos del grupo pueden consultar el directorio'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        m.id AS membership_id,
        m.user_id,
        COALESCE(NULLIF(btrim(p.nombre), ''), 'Vecino') AS nombre,
        m.rol,
        CASE m.rol
            WHEN 'admin' THEN 'Administrador'
            WHEN 'presidente' THEN 'Presidenta'
            WHEN 'tesorero' THEN 'Tesorera'
            WHEN 'secretario' THEN 'Secretaria'
            WHEN 'fiscal' THEN 'Fiscal'
            WHEN 'vocal' THEN 'Vocal'
            WHEN 'suplente' THEN 'Suplente'
            ELSE 'Vecino'
        END AS etiqueta_rol,
        (m.rol <> 'miembro') AS es_directiva
    FROM public.memberships m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.group_id = p_group_id
      AND m.estado = 'activo'
    ORDER BY
        CASE m.rol
            WHEN 'presidente' THEN 1
            WHEN 'tesorero' THEN 2
            WHEN 'secretario' THEN 3
            WHEN 'fiscal' THEN 4
            WHEN 'vocal' THEN 5
            WHEN 'suplente' THEN 6
            WHEN 'admin' THEN 7
            ELSE 8
        END,
        lower(COALESCE(p.nombre, ''));
END;
$$;

-- Actualizar update_member_role para aceptar fiscal y vocal
CREATE OR REPLACE FUNCTION public.update_member_role(
    p_membership_id uuid,
    p_new_role text
)
RETURNS public.memberships
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_target public.memberships%ROWTYPE;
    v_remaining_admins integer;
BEGIN
    IF p_new_role NOT IN ('admin', 'presidente', 'tesorero', 'secretario', 'fiscal', 'vocal', 'suplente', 'miembro') THEN
        RAISE EXCEPTION 'INVALID_ROLE: Rol no permitido (%).', p_new_role
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_target
    FROM public.memberships
    WHERE id = p_membership_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND: La membresía no existe'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_group_admin(v_target.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo el Superadministrador puede asignar roles directivos'
            USING ERRCODE = '42501';
    END IF;

    IF v_target.rol = 'admin' AND p_new_role <> 'admin' THEN
        SELECT count(*) INTO v_remaining_admins
        FROM public.memberships
        WHERE group_id = v_target.group_id
          AND estado = 'activo'
          AND rol = 'admin'
          AND id <> v_target.id;

        IF v_remaining_admins < 1 THEN
            RAISE EXCEPTION 'LAST_ADMIN: No puedes quitar el rol al último Superadministrador'
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    UPDATE public.memberships
    SET rol = p_new_role
    WHERE id = v_target.id
    RETURNING * INTO v_target;

    RETURN v_target;
END;
$$;

-- 4. RPC: Solicitud de registro con DNI + celular + correo (queda PENDIENTE hasta aprobación)
CREATE OR REPLACE FUNCTION public.request_membership_with_dni(
    p_dni text,
    p_nombre text,
    p_telefono text,
    p_correo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_clean_dni text := regexp_replace(COALESCE(p_dni, ''), '[^0-9]', '', 'g');
    v_group_id uuid;
    v_roster public.association_roster%ROWTYPE;
    v_found_in_roster boolean := false;
    v_membership_id uuid;
    v_estado text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión'
            USING ERRCODE = '28000';
    END IF;

    IF length(v_clean_dni) <> 8 THEN
        RAISE EXCEPTION 'INVALID_DNI: El DNI debe tener exactamente 8 dígitos'
            USING ERRCODE = '22023';
    END IF;

    -- Tomar el grupo principal de la asociación
    SELECT id INTO v_group_id
    FROM public.groups
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_group_id IS NULL THEN
        RAISE EXCEPTION 'GROUP_NOT_FOUND: No hay grupo configurado'
            USING ERRCODE = 'P0002';
    END IF;

    -- Actualizar perfil con DNI, nombre, celular y consentimiento Ley 29733
    UPDATE public.profiles
    SET nombre = COALESCE(NULLIF(btrim(p_nombre), ''), nombre),
        telefono = COALESCE(NULLIF(btrim(p_telefono), ''), telefono),
        dni = v_clean_dni,
        consentimiento_datos = true,
        consentimiento_at = COALESCE(consentimiento_at, now())
    WHERE id = v_user_id;

    -- Verificar si el DNI existe en el Padrón Oficial
    SELECT * INTO v_roster
    FROM public.association_roster
    WHERE group_id = v_group_id
      AND btrim(dni) = v_clean_dni
      AND estado = 'activo'
    LIMIT 1;

    IF FOUND THEN
        v_found_in_roster := true;
    END IF;

    -- Crear solicitud en estado 'pendiente' (NO se activa hasta que apruebe directiva)
    INSERT INTO public.memberships (group_id, user_id, rol, estado)
    VALUES (v_group_id, v_user_id, 'miembro', 'pendiente')
    ON CONFLICT (group_id, user_id) DO UPDATE
    SET estado = CASE
            WHEN public.memberships.estado = 'activo' THEN 'activo'
            ELSE 'pendiente'
        END
    RETURNING id, estado INTO v_membership_id, v_estado;

    RETURN jsonb_build_object(
        'membership_id', v_membership_id,
        'estado', v_estado,
        'found_in_roster', v_found_in_roster,
        'roster_name', CASE WHEN v_found_in_roster THEN v_roster.apellidos_nombres ELSE NULL END
    );
END;
$$;

-- 5. RPC: Aprobar vecino y vincular automáticamente su DNI con el Padrón Oficial
--    Ejecutable por: Admin, Presidenta, Tesorera, Fiscal o Vocal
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
    v_auth_email text;
    v_roster public.association_roster%ROWTYPE;
    v_linked boolean := false;
    v_charges_transferred integer := 0;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión'
            USING ERRCODE = '28000';
    END IF;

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

    -- Activar membresía
    UPDATE public.memberships
    SET estado = 'activo',
        aprobado_por = v_actor,
        retirado_at = NULL,
        retirado_por = NULL,
        motivo_retiro = NULL
    WHERE id = v_m.id
    RETURNING * INTO v_m;

    -- Si el vecino registró su DNI y existe en el Padrón Oficial, vincular automáticamente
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

            -- Heredar dirección Mz./Lote y rol directivo del padrón si correspondía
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

            -- Transferir cargos, multas y asistencia pre-registradas al usuario aprobado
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

GRANT EXECUTE ON FUNCTION public.request_membership_with_dni(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_member_and_link_roster(uuid) TO authenticated;
