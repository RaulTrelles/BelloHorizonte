-- ============================================================================
-- Migración v2.20 (Pre-validación de Registro por DNI, Celular y Nombre):
-- 1. Crea `public.validate_dni_registration_precheck(p_dni, p_nombre, p_telefono, p_email)`
--    ejecutable antes de crear cuenta en `auth.users` para evitar cuentas huérfanas.
-- 2. Verifica sin exponer datos de terceros:
--    - Celular o correo ya registrado en `profiles` / `auth.users`.
--    - DNI existente y activo en `association_roster`.
--    - DNI no vinculado previamente a otra cuenta.
--    - Coincidencia razonable del nombre ingresado con el titular del DNI.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_dni_registration_precheck(
    p_dni text,
    p_nombre text,
    p_telefono text,
    p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_clean_dni text := regexp_replace(COALESCE(p_dni, ''), '[^0-9]', '', 'g');
    v_phone_digits text := regexp_replace(COALESCE(p_telefono, ''), '[^0-9]', '', 'g');
    v_phone_last9 text := right(v_phone_digits, 9);
    v_clean_email text := lower(btrim(COALESCE(p_email, '')));
    v_roster public.association_roster%ROWTYPE;
    v_norm_input text;
    v_norm_roster text;
    v_input_tokens text[];
    v_token text;
    v_meaningful_count integer := 0;
    v_matched_count integer := 0;
BEGIN
    IF length(v_clean_dni) <> 8 THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'INVALID_DNI',
            'message', 'El DNI debe tener exactamente 8 dígitos.'
        );
    END IF;

    IF length(v_phone_digits) < 9 THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'INVALID_PHONE',
            'message', 'Ingresa un número de celular válido (mínimo 9 dígitos).'
        );
    END IF;

    -- 1. Verificar si el celular ya está registrado en profiles o auth.users
    IF EXISTS (
        SELECT 1
        FROM public.profiles pr
        WHERE right(regexp_replace(COALESCE(pr.telefono, ''), '[^0-9]', '', 'g'), 9) = v_phone_last9
    ) OR EXISTS (
        SELECT 1
        FROM auth.users u
        WHERE u.email = '51' || v_phone_last9 || '@vecino.bellohorizonte.app'
    ) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'PHONE_ALREADY_REGISTERED',
            'message', 'El número de celular ingresado ya se encuentra registrado en otra cuenta.'
        );
    END IF;

    -- 2. Verificar si el correo opcional ya está registrado en auth.users
    IF v_clean_email <> '' AND EXISTS (
        SELECT 1
        FROM auth.users u
        WHERE lower(u.email) = v_clean_email
    ) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'EMAIL_ALREADY_REGISTERED',
            'message', 'El correo electrónico ingresado ya se encuentra registrado en otra cuenta.'
        );
    END IF;

    -- 3. Verificar que el DNI exista en el Padrón Oficial activo
    SELECT *
    INTO v_roster
    FROM public.association_roster r
    WHERE btrim(r.dni) = v_clean_dni
      AND r.estado = 'activo'
    ORDER BY r.created_at ASC
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'ROSTER_DNI_NOT_FOUND',
            'message', 'El DNI ingresado no figura en el Padrón Oficial de la asociación.'
        );
    END IF;

    -- 4. Verificar que el DNI no esté vinculado ya a otro usuario
    IF v_roster.linked_user_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'ROSTER_ALREADY_LINKED',
            'message', 'Este DNI ya se encuentra vinculado a otra cuenta activa o pendiente.'
        );
    END IF;

    -- 5. Verificar coincidencia de nombre con el titular del DNI en el padrón
    v_norm_input := lower(translate(btrim(COALESCE(p_nombre, '')), 'áéíóúÁÉÍÓÚñÑüÜ', 'aeiouAEIOUnNuU'));
    v_norm_roster := lower(translate(btrim(COALESCE(v_roster.apellidos_nombres, '')), 'áéíóúÁÉÍÓÚñÑüÜ', 'aeiouAEIOUnNuU'));
    v_input_tokens := regexp_split_to_array(regexp_replace(v_norm_input, '[^a-z0-9\s]', ' ', 'g'), '\s+');

    FOREACH v_token IN ARRAY v_input_tokens LOOP
        IF length(v_token) >= 2 AND v_token NOT IN ('de', 'del', 'la', 'las', 'los', 'y') THEN
            v_meaningful_count := v_meaningful_count + 1;
            IF position(' ' || v_token || ' ' IN ' ' || regexp_replace(v_norm_roster, '[^a-z0-9\s]', ' ', 'g') || ' ') > 0 THEN
                v_matched_count := v_matched_count + 1;
            END IF;
        END IF;
    END LOOP;

    IF v_meaningful_count = 0 OR (v_meaningful_count = 1 AND v_matched_count < 1) OR (v_meaningful_count >= 2 AND v_matched_count < 2) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'NAME_MISMATCH',
            'message', 'El nombre ingresado no coincide con el titular del DNI registrado en el Padrón Oficial.'
        );
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'code', 'OK',
        'message', 'Validación correcta.'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.validate_dni_registration_precheck(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_dni_registration_precheck(text, text, text, text) TO anon, authenticated, service_role;
