-- ============================================================================
-- Migración v2.19 (Solicitud de Acceso con Vinculación Automática por DNI):
-- 1. Crea `request_group_access_by_dni(p_dni, p_nombre, p_telefono, p_consentimiento, p_direccion_lote)`:
--    - Elimina la dependencia de Código de Invitación para solicitar acceso.
--    - Valida DNI (8 dígitos), celular (>= 9 dígitos) y dirección/lote obligatorios.
--    - Verifica que el DNI exista en `association_roster` activo y no esté
--      vinculado a otra cuenta; vincula `linked_user_id` y hereda cargos/multas
--      automáticamente al enviar la solicitud.
--    - Crea la membresía en estado `'pendiente'` para aprobación.
-- 2. Restringe `can_approve_new_members(p_group_id)` exclusivamente a:
--    `admin`, `presidente` y `tesorero`.
-- ============================================================================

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
          AND m.rol IN ('admin', 'presidente', 'tesorero')
    );
$$;

CREATE OR REPLACE FUNCTION public.request_group_access_by_dni(
    p_dni text,
    p_nombre text,
    p_telefono text,
    p_consentimiento boolean,
    p_direccion_lote text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_clean_dni text := regexp_replace(COALESCE(p_dni, ''), '[^0-9]', '', 'g');
    v_clean_name text := btrim(COALESCE(p_nombre, ''));
    v_clean_phone text := btrim(COALESCE(p_telefono, ''));
    v_phone_digits text := regexp_replace(COALESCE(p_telefono, ''), '[^0-9]', '', 'g');
    v_clean_lote text := btrim(COALESCE(p_direccion_lote, ''));
    v_roster public.association_roster%ROWTYPE;
    v_group public.groups%ROWTYPE;
    v_membership public.memberships%ROWTYPE;
    v_final_name text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión para solicitar acceso'
            USING ERRCODE = '28000';
    END IF;

    IF p_consentimiento IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'CONSENT_REQUIRED: Debes aceptar el consentimiento de datos personales (Ley 29733)'
            USING ERRCODE = 'P0001';
    END IF;

    IF length(v_clean_dni) <> 8 THEN
        RAISE EXCEPTION 'INVALID_DNI: Ingresa un número de DNI válido de 8 dígitos'
            USING ERRCODE = '22023';
    END IF;

    IF length(v_phone_digits) < 9 THEN
        RAISE EXCEPTION 'INVALID_PHONE: Ingresa un número de celular válido (mínimo 9 dígitos)'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_clean_lote = '' THEN
        RAISE EXCEPTION 'INVALID_ADDRESS: La dirección o Manzana/Lote es obligatoria'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_roster
    FROM public.association_roster r
    WHERE btrim(r.dni) = v_clean_dni
      AND r.estado = 'activo'
    ORDER BY r.created_at ASC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ROSTER_DNI_NOT_FOUND: Tu DNI no figura en el Padrón Oficial. Solicita a la Directiva que te registre primero.'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_roster.linked_user_id IS NOT NULL AND v_roster.linked_user_id <> v_user_id THEN
        RAISE EXCEPTION 'ROSTER_ALREADY_LINKED: Este DNI ya se encuentra vinculado a otra cuenta.'
            USING ERRCODE = '23505';
    END IF;

    SELECT * INTO v_group
    FROM public.groups
    WHERE id = v_roster.group_id;

    v_final_name := COALESCE(
        NULLIF(v_clean_name, ''),
        NULLIF(btrim(v_roster.apellidos_nombres), ''),
        'Vecino'
    );

    -- Actualiza o crea perfil con DNI, celular, dirección de lote y consentimiento Ley 29733
    INSERT INTO public.profiles (
        id,
        nombre,
        dni,
        telefono,
        direccion_lote,
        consentimiento_datos,
        consentimiento_at,
        updated_at
    )
    VALUES (
        v_user_id,
        v_final_name,
        v_clean_dni,
        v_clean_phone,
        v_clean_lote,
        true,
        now(),
        now()
    )
    ON CONFLICT (id) DO UPDATE
    SET nombre = COALESCE(NULLIF(EXCLUDED.nombre, ''), public.profiles.nombre),
        dni = EXCLUDED.dni,
        telefono = EXCLUDED.telefono,
        direccion_lote = EXCLUDED.direccion_lote,
        consentimiento_datos = true,
        consentimiento_at = COALESCE(public.profiles.consentimiento_at, now()),
        updated_at = now();

    -- Vinculación automática del padrón oficial con la cuenta del solicitante
    UPDATE public.association_roster
    SET linked_user_id = v_user_id,
        linked_at = now(),
        telefono = COALESCE(NULLIF(btrim(telefono), ''), v_clean_phone)
    WHERE id = v_roster.id;

    -- Heredar cargos y multas emitidos previamente al padrón antes de crear la cuenta
    IF to_regclass('public.member_charges') IS NOT NULL THEN
        EXECUTE '
            UPDATE public.member_charges
            SET user_id = $1
            WHERE roster_id = $2
              AND user_id IS NULL
        ' USING v_user_id, v_roster.id;
    END IF;

    IF to_regclass('public.attendance_fines') IS NOT NULL THEN
        EXECUTE '
            UPDATE public.attendance_fines
            SET user_id = $1
            WHERE roster_id = $2
              AND user_id IS NULL
        ' USING v_user_id, v_roster.id;
    END IF;

    SELECT *
    INTO v_membership
    FROM public.memberships m
    WHERE m.group_id = v_roster.group_id
      AND m.user_id = v_user_id
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'group_id', v_group.id,
            'group_name', v_group.nombre,
            'membership_id', v_membership.id,
            'rol', v_membership.rol,
            'estado', v_membership.estado,
            'roster_id', v_roster.id,
            'already_member', true
        );
    END IF;

    INSERT INTO public.memberships (group_id, user_id, rol, estado)
    VALUES (
        v_roster.group_id,
        v_user_id,
        COALESCE(v_roster.rol_asignado, 'miembro'),
        'pendiente'
    )
    RETURNING * INTO v_membership;

    RETURN jsonb_build_object(
        'group_id', v_group.id,
        'group_name', v_group.nombre,
        'membership_id', v_membership.id,
        'rol', v_membership.rol,
        'estado', v_membership.estado,
        'roster_id', v_roster.id,
        'already_member', false
    );
END;
$$;

REVOKE ALL ON FUNCTION public.request_group_access_by_dni(text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_group_access_by_dni(text, text, text, boolean, text) TO authenticated, service_role;
