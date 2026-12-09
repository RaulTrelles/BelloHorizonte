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

    IF v_m.estado NOT IN ('pendiente', 'activo') THEN
        RAISE EXCEPTION 'INVALID_MEMBERSHIP_STATE: Solo se pueden aprobar solicitudes pendientes o vincular membresías activas'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_profile FROM public.profiles WHERE id = v_m.user_id;
    SELECT email INTO v_auth_email FROM auth.users WHERE id = v_m.user_id;

    IF v_m.estado = 'pendiente' THEN
        UPDATE public.memberships
        SET estado = 'activo',
            aprobado_por = v_actor,
            retirado_at = NULL,
            retirado_por = NULL,
            motivo_retiro = NULL
        WHERE id = v_m.id
        RETURNING * INTO v_m;
    END IF;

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
                NULLIF(
                    btrim(
                        concat_ws(
                            ' ',
                            CASE
                                WHEN NULLIF(btrim(v_roster.manzana), '') IS NOT NULL
                                THEN 'Mz. ' || btrim(v_roster.manzana)
                            END,
                            CASE
                                WHEN NULLIF(btrim(v_roster.lote), '') IS NOT NULL
                                THEN 'Lt. ' || btrim(v_roster.lote)
                            END
                        )
                    ),
                    ''
                )
            )
            WHERE id = v_m.user_id;

            IF v_roster.rol_asignado <> 'miembro' AND v_m.rol = 'miembro' THEN
                UPDATE public.memberships
                SET rol = v_roster.rol_asignado
                WHERE id = v_m.id
                RETURNING * INTO v_m;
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
        'estado', v_m.estado,
        'linked_to_roster', v_linked,
        'charges_transferred', v_charges_transferred
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.approve_member_and_link_roster(uuid) TO authenticated;
