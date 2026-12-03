-- ============================================================================
-- Migración v2 (100% Aditiva / Expand-Only):
-- Gobernanza, 6 Roles, Padrón con DNI, Directorio, Retiro de Vecinos,
-- Proyectos/Trámites, Tesorería/Estado de Cuenta, Multas por Inasistencia
-- y Aprobación de Actas configurable (Asociación Bello Horizonte)
--
-- GARANTÍA DE RETROCOMPATIBILIDAD:
--   - NO elimina ni renombra tablas, columnas, RPCs ni Edge Functions de v1.
--   - Compatible con la app móvil 1.0.1 en producción/revisión.
-- ============================================================================

-- ============================================================================
-- 1. Ampliación retrocompatible de memberships y groups
-- ============================================================================

DO $$
DECLARE
    v_constraint_name text;
BEGIN
    -- Ampliar CHECK de memberships.rol -> 6 roles
    FOR v_constraint_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.memberships'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%rol%'
    LOOP
        EXECUTE format('ALTER TABLE public.memberships DROP CONSTRAINT %I', v_constraint_name);
    END LOOP;

    ALTER TABLE public.memberships
        ADD CONSTRAINT memberships_rol_check
        CHECK (rol IN ('admin', 'presidente', 'tesorero', 'secretario', 'suplente', 'miembro'));

    -- Ampliar CHECK de memberships.estado -> incluir 'retirado' (baja lógica)
    FOR v_constraint_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.memberships'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%estado%'
    LOOP
        EXECUTE format('ALTER TABLE public.memberships DROP CONSTRAINT %I', v_constraint_name);
    END LOOP;

    ALTER TABLE public.memberships
        ADD CONSTRAINT memberships_estado_check
        CHECK (estado IN ('pendiente', 'activo', 'suspendido', 'retirado'));
END $$;

ALTER TABLE public.memberships
    ADD COLUMN IF NOT EXISTS retirado_at timestamptz,
    ADD COLUMN IF NOT EXISTS retirado_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS motivo_retiro text;

COMMENT ON COLUMN public.memberships.retirado_at IS 'Fecha/hora de baja lógica del vecino (exclusivo admin/presidente).';
COMMENT ON COLUMN public.memberships.retirado_por IS 'Directivo (admin o presidente) que registró el retiro del vecino.';
COMMENT ON COLUMN public.memberships.motivo_retiro IS 'Motivo documentado del retiro del vecino.';

ALTER TABLE public.groups
    ADD COLUMN IF NOT EXISTS actas_roles_aprobacion text[] NOT NULL
        DEFAULT ARRAY['presidente', 'secretario', 'tesorero']::text[];

COMMENT ON COLUMN public.groups.actas_roles_aprobacion IS 'Roles requeridos para aprobar actas oficiales (administrado por superadmin).';

-- ============================================================================
-- 2. Helpers RLS granulares por rol (SECURITY DEFINER, search_path = public)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_group_president_or_admin(p_group_id uuid)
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
          AND m.rol IN ('admin', 'presidente')
    );
$$;

CREATE OR REPLACE FUNCTION public.is_group_treasurer_or_admin(p_group_id uuid)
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
          AND m.rol IN ('admin', 'tesorero')
    );
$$;

CREATE OR REPLACE FUNCTION public.can_view_group_treasury(p_group_id uuid)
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

-- Actualizar helper general de directiva para incluir tesorero y suplente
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
          AND m.rol IN ('admin', 'presidente', 'tesorero', 'secretario', 'suplente')
    );
$$;

-- Permitir a admin, presidente y tesorero consultar perfiles de socios del grupo
-- (fcm_token sigue revocado por privilegio de columna en profiles)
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
              AND my_m.rol IN ('admin', 'presidente', 'tesorero')
              AND target_m.user_id = p_profile_id
        );
$$;

-- Permitir también a presidenta ver y aprobar solicitudes de membresía del grupo
DROP POLICY IF EXISTS memberships_select_president ON public.memberships;
CREATE POLICY memberships_select_president
    ON public.memberships
    FOR SELECT
    TO authenticated
    USING (public.can_view_group_treasury(group_id));

DROP POLICY IF EXISTS memberships_update_president ON public.memberships;
CREATE POLICY memberships_update_president
    ON public.memberships
    FOR UPDATE
    TO authenticated
    USING (public.is_group_president_or_admin(group_id))
    WITH CHECK (public.is_group_president_or_admin(group_id));

-- ============================================================================
-- 3. Padrón Oficial Pre-registrado (association_roster con DNI)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.association_roster (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    apellidos_nombres text NOT NULL,
    manzana text,
    lote text,
    dni text,
    telefono text,
    correo text,
    rol_asignado text NOT NULL DEFAULT 'miembro'
        CHECK (rol_asignado IN ('admin', 'presidente', 'tesorero', 'secretario', 'suplente', 'miembro')),
    linked_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    linked_at timestamptz,
    estado text NOT NULL DEFAULT 'activo'
        CHECK (estado IN ('activo', 'retirado')),
    created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.association_roster IS 'Padrón oficial de propietarios/vecinos pre-registrados (con DNI para vinculación segura en login; protegido por Ley 29733).';

CREATE UNIQUE INDEX IF NOT EXISTS idx_association_roster_group_dni
    ON public.association_roster (group_id, btrim(dni))
    WHERE dni IS NOT NULL AND btrim(dni) <> '';

CREATE INDEX IF NOT EXISTS idx_association_roster_group_estado
    ON public.association_roster (group_id, estado);

CREATE INDEX IF NOT EXISTS idx_association_roster_linked_user
    ON public.association_roster (linked_user_id)
    WHERE linked_user_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_association_roster_updated_at ON public.association_roster;
CREATE TRIGGER trg_association_roster_updated_at
    BEFORE UPDATE ON public.association_roster
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.association_roster ENABLE ROW LEVEL SECURITY;

-- Solo admin, presidente y tesorero ven el padrón completo con DNI/lote
DROP POLICY IF EXISTS roster_select_board ON public.association_roster;
CREATE POLICY roster_select_board
    ON public.association_roster
    FOR SELECT
    TO authenticated
    USING (
        public.can_view_group_treasury(group_id)
        OR linked_user_id = auth.uid()
    );

DROP POLICY IF EXISTS roster_manage_admin_president_treasurer ON public.association_roster;
CREATE POLICY roster_manage_admin_president_treasurer
    ON public.association_roster
    FOR ALL
    TO authenticated
    USING (public.can_view_group_treasury(group_id))
    WITH CHECK (public.can_view_group_treasury(group_id));

-- ============================================================================
-- 4. RPCs: Directorio de Vecinos (Nombre + Cargo/Vecino), Retiro y Roles
-- ============================================================================

-- Directorio visible para TODOS los socios activos del grupo.
-- Ley 29733: expone ÚNICAMENTE Nombre + Cargo (o 'Vecino').
-- NO expone DNI, lote, teléfono, correo ni fcm_token.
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
            WHEN 'suplente' THEN 4
            WHEN 'admin' THEN 5
            ELSE 6
        END,
        lower(COALESCE(p.nombre, ''));
END;
$$;

-- Retiro seguro de vecino (baja lógica auditada): EXCLUSIVO Presidenta y Superadmin
CREATE OR REPLACE FUNCTION public.remove_group_member(
    p_membership_id uuid,
    p_motivo text DEFAULT NULL
)
RETURNS public.memberships
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_target public.memberships%ROWTYPE;
    v_remaining_admins integer;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión'
            USING ERRCODE = '28000';
    END IF;

    SELECT * INTO v_target
    FROM public.memberships
    WHERE id = p_membership_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND: La membresía indicada no existe'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_group_president_or_admin(v_target.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo la Presidenta o el Superadministrador pueden retirar vecinos'
            USING ERRCODE = '42501';
    END IF;

    IF v_target.user_id = v_actor THEN
        RAISE EXCEPTION 'CANNOT_REMOVE_SELF: No puedes retirarte a ti mismo desde esta acción'
            USING ERRCODE = 'P0001';
    END IF;

    -- Si se intenta retirar a un admin, verificar que quede al menos otro admin activo
    IF v_target.rol = 'admin' THEN
        IF NOT public.is_group_admin(v_target.group_id) THEN
            RAISE EXCEPTION 'FORBIDDEN: Solo un Superadministrador puede retirar a otro administrador'
                USING ERRCODE = '42501';
        END IF;

        SELECT count(*) INTO v_remaining_admins
        FROM public.memberships
        WHERE group_id = v_target.group_id
          AND estado = 'activo'
          AND rol = 'admin'
          AND id <> v_target.id;

        IF v_remaining_admins < 1 THEN
            RAISE EXCEPTION 'LAST_ADMIN: Debe permanecer al menos un Superadministrador activo'
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    UPDATE public.memberships
    SET estado = 'retirado',
        retirado_at = now(),
        retirado_por = v_actor,
        motivo_retiro = NULLIF(btrim(COALESCE(p_motivo, '')), '')
    WHERE id = v_target.id
    RETURNING * INTO v_target;

    -- Marcar también en padrón si estaba vinculado
    UPDATE public.association_roster
    SET estado = 'retirado'
    WHERE group_id = v_target.group_id
      AND linked_user_id = v_target.user_id;

    RETURN v_target;
END;
$$;

-- Cambio de rol directivo: EXCLUSIVO Superadministrador (admin)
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
    IF p_new_role NOT IN ('admin', 'presidente', 'tesorero', 'secretario', 'suplente', 'miembro') THEN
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

-- Vinculación de cuenta de vecino con su ficha del Padrón Oficial (por DNI)
-- Hereda automáticamente cargos/cuotas pre-asignadas a su ficha del padrón.
CREATE OR REPLACE FUNCTION public.link_my_account_with_roster(
    p_group_id uuid,
    p_dni text
)
RETURNS public.association_roster
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_clean_dni text := regexp_replace(COALESCE(p_dni, ''), '[^0-9]', '', 'g');
    v_roster public.association_roster%ROWTYPE;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión'
            USING ERRCODE = '28000';
    END IF;

    IF length(v_clean_dni) < 8 THEN
        RAISE EXCEPTION 'INVALID_DNI: Ingresa un número de DNI válido de 8 dígitos'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_roster
    FROM public.association_roster
    WHERE group_id = p_group_id
      AND btrim(dni) = v_clean_dni
      AND estado = 'activo'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ROSTER_NOT_FOUND: No se encontró ese DNI en el padrón oficial del grupo'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_roster.linked_user_id IS NOT NULL AND v_roster.linked_user_id <> v_user_id THEN
        RAISE EXCEPTION 'ROSTER_ALREADY_LINKED: Este DNI ya está vinculado a otra cuenta'
            USING ERRCODE = '23505';
    END IF;

    UPDATE public.association_roster
    SET linked_user_id = v_user_id,
        linked_at = now()
    WHERE id = v_roster.id
    RETURNING * INTO v_roster;

    -- Heredar cargos de tesorería que la tesorera haya cargado antes del registro del vecino
    IF to_regclass('public.member_charges') IS NOT NULL THEN
        EXECUTE '
            UPDATE public.member_charges
            SET user_id = $1
            WHERE roster_id = $2
              AND user_id IS NULL
        ' USING v_user_id, v_roster.id;
    END IF;

    RETURN v_roster;
END;
$$;

-- ============================================================================
-- 5. Proyectos y Avance de la Asociación (Agua, Luz, Pistas, Trámites)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.projects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    titulo text NOT NULL,
    categoria text NOT NULL DEFAULT 'infraestructura'
        CHECK (categoria IN ('agua', 'luz', 'pistas', 'seguridad', 'legal', 'infraestructura', 'otro')),
    descripcion text,
    estado text NOT NULL DEFAULT 'propuesta'
        CHECK (estado IN ('propuesta', 'aprobado', 'en_tramite', 'en_ejecucion', 'concluido', 'cancelado')),
    avance_porcentaje integer NOT NULL DEFAULT 0
        CHECK (avance_porcentaje BETWEEN 0 AND 100),
    meta_recaudacion numeric(12, 2) NOT NULL DEFAULT 0
        CHECK (meta_recaudacion >= 0),
    monto_recaudado_manual numeric(12, 2) NOT NULL DEFAULT 0
        CHECK (monto_recaudado_manual >= 0),
    meeting_id uuid REFERENCES public.meetings(id) ON DELETE SET NULL,
    minute_id uuid REFERENCES public.minutes(id) ON DELETE SET NULL,
    responsable_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.projects IS 'Proyectos comunitarios (agua, luz, pistas, trámites) y avance de recaudación por proyecto.';

CREATE INDEX IF NOT EXISTS idx_projects_group_estado
    ON public.projects (group_id, estado, updated_at DESC);

DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at
    BEFORE UPDATE ON public.projects
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- Proteger monto_recaudado_manual: SOLO Tesorera o Admin pueden modificar la recaudación
CREATE OR REPLACE FUNCTION public.enforce_project_treasury_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NOT NULL
       AND NEW.monto_recaudado_manual IS DISTINCT FROM OLD.monto_recaudado_manual
       AND NOT public.is_group_treasurer_or_admin(NEW.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN_TREASURER_ONLY: Solo la Tesorera o el Administrador pueden actualizar la recaudación del proyecto'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_projects_treasury_guard ON public.projects;
CREATE TRIGGER trg_projects_treasury_guard
    BEFORE UPDATE ON public.projects
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_project_treasury_fields();

CREATE TABLE IF NOT EXISTS public.project_milestones (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    titulo text NOT NULL,
    entidad text,
    numero_expediente text,
    estado text NOT NULL DEFAULT 'pendiente'
        CHECK (estado IN ('pendiente', 'en_tramite', 'observado', 'completado')),
    fecha_objetivo date,
    fecha_completado date,
    observaciones text,
    documento_url text,
    created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.project_milestones IS 'Hitos, trámites y expedientes (Sedapal, Luz del Sur, Municipalidad) de cada proyecto.';

CREATE INDEX IF NOT EXISTS idx_project_milestones_project
    ON public.project_milestones (project_id, estado);

DROP TRIGGER IF EXISTS trg_project_milestones_updated_at ON public.project_milestones;
CREATE TRIGGER trg_project_milestones_updated_at
    BEFORE UPDATE ON public.project_milestones
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_milestones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS projects_select_members ON public.projects;
CREATE POLICY projects_select_members
    ON public.projects
    FOR SELECT
    TO authenticated
    USING (public.is_active_member(group_id));

DROP POLICY IF EXISTS projects_write_board ON public.projects;
CREATE POLICY projects_write_board
    ON public.projects
    FOR ALL
    TO authenticated
    USING (public.can_view_group_treasury(group_id))
    WITH CHECK (public.can_view_group_treasury(group_id));

DROP POLICY IF EXISTS milestones_select_members ON public.project_milestones;
CREATE POLICY milestones_select_members
    ON public.project_milestones
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.projects pr
            WHERE pr.id = project_milestones.project_id
              AND public.is_active_member(pr.group_id)
        )
    );

DROP POLICY IF EXISTS milestones_write_board ON public.project_milestones;
CREATE POLICY milestones_write_board
    ON public.project_milestones
    FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.projects pr
            WHERE pr.id = project_milestones.project_id
              AND public.is_group_board_or_admin(pr.group_id)
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.projects pr
            WHERE pr.id = project_milestones.project_id
              AND public.is_group_board_or_admin(pr.group_id)
        )
    );

-- ============================================================================
-- 6. Tesorería: Cuotas, Cargos Individuales, Pagos y Multas por Inasistencia
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.fee_concepts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
    titulo text NOT NULL,
    tipo text NOT NULL DEFAULT 'cuota_ordinaria'
        CHECK (tipo IN ('cuota_ordinaria', 'cuota_extraordinaria', 'cuota_proyecto')),
    monto numeric(10, 2) NOT NULL CHECK (monto > 0),
    moneda text NOT NULL DEFAULT 'PEN',
    periodo text,
    fecha_vencimiento date,
    created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.fee_concepts IS 'Conceptos de cuotas ordinarias, extraordinarias o de proyectos (gestionados exclusivamente por Tesorera/Admin).';

CREATE INDEX IF NOT EXISTS idx_fee_concepts_group
    ON public.fee_concepts (group_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.attendance_fines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    meeting_id uuid NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
    user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
    roster_id uuid REFERENCES public.association_roster(id) ON DELETE CASCADE,
    monto numeric(10, 2) NOT NULL CHECK (monto > 0),
    motivo text NOT NULL DEFAULT 'Inasistencia a reunión convocada',
    estado text NOT NULL DEFAULT 'propuesta'
        CHECK (estado IN ('propuesta', 'aprobada', 'exonerada', 'rechazada')),
    propuesta_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    aprobada_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    aprobada_at timestamptz,
    observacion_revision text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT attendance_fines_subject_check CHECK (user_id IS NOT NULL OR roster_id IS NOT NULL)
);

COMMENT ON TABLE public.attendance_fines IS 'Multas por inasistencia: propuestas por Tesorera y aprobadas/exoneradas por Presidenta.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_fines_meeting_user
    ON public.attendance_fines (meeting_id, user_id)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_fines_group_estado
    ON public.attendance_fines (group_id, estado, created_at DESC);

DROP TRIGGER IF EXISTS trg_attendance_fines_updated_at ON public.attendance_fines;
CREATE TRIGGER trg_attendance_fines_updated_at
    BEFORE UPDATE ON public.attendance_fines
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.member_charges (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
    roster_id uuid REFERENCES public.association_roster(id) ON DELETE CASCADE,
    tipo_origen text NOT NULL CHECK (tipo_origen IN ('cuota', 'multa')),
    fee_concept_id uuid REFERENCES public.fee_concepts(id) ON DELETE CASCADE,
    fine_id uuid UNIQUE REFERENCES public.attendance_fines(id) ON DELETE CASCADE,
    descripcion text NOT NULL,
    monto_total numeric(10, 2) NOT NULL CHECK (monto_total > 0),
    monto_pagado numeric(10, 2) NOT NULL DEFAULT 0 CHECK (monto_pagado >= 0),
    estado text NOT NULL DEFAULT 'pendiente'
        CHECK (estado IN ('pendiente', 'parcial', 'pagado', 'exonerado', 'anulado')),
    fecha_vencimiento date,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT member_charges_subject_check CHECK (user_id IS NOT NULL OR roster_id IS NOT NULL)
);

COMMENT ON TABLE public.member_charges IS 'Cargos individuales (cuotas y multas aprobadas) que alimentan el Estado de Cuenta de cada vecino.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_member_charges_concept_user
    ON public.member_charges (fee_concept_id, user_id)
    WHERE fee_concept_id IS NOT NULL AND user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_member_charges_concept_roster
    ON public.member_charges (fee_concept_id, roster_id)
    WHERE fee_concept_id IS NOT NULL AND roster_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_member_charges_group_user
    ON public.member_charges (group_id, user_id, estado);

DROP TRIGGER IF EXISTS trg_member_charges_updated_at ON public.member_charges;
CREATE TRIGGER trg_member_charges_updated_at
    BEFORE UPDATE ON public.member_charges
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    charge_id uuid NOT NULL REFERENCES public.member_charges(id) ON DELETE CASCADE,
    user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    roster_id uuid REFERENCES public.association_roster(id) ON DELETE SET NULL,
    monto numeric(10, 2) NOT NULL CHECK (monto > 0),
    metodo text NOT NULL DEFAULT 'efectivo'
        CHECK (metodo IN ('efectivo', 'yape', 'plin', 'transferencia', 'deposito')),
    nro_operacion text,
    recibo_numero text,
    observacion text,
    registrado_por uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    paid_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.payments IS 'Pagos registrados EXCLUSIVAMENTE por Tesorera o Admin. Presidenta solo tiene lectura.';

CREATE INDEX IF NOT EXISTS idx_payments_charge
    ON public.payments (charge_id, paid_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_group_paid
    ON public.payments (group_id, paid_at DESC);

-- Trigger automático: al insertar/actualizar/eliminar un pago, recalcula saldo del cargo
CREATE OR REPLACE FUNCTION public.recalculate_charge_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_charge_id uuid := COALESCE(NEW.charge_id, OLD.charge_id);
    v_total_paid numeric(10, 2);
    v_charge public.member_charges%ROWTYPE;
    v_new_estado text;
BEGIN
    SELECT * INTO v_charge
    FROM public.member_charges
    WHERE id = v_charge_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(SUM(monto), 0) INTO v_total_paid
    FROM public.payments
    WHERE charge_id = v_charge_id;

    IF v_charge.estado IN ('exonerado', 'anulado') THEN
        v_new_estado := v_charge.estado;
    ELSIF v_total_paid >= v_charge.monto_total THEN
        v_new_estado := 'pagado';
    ELSIF v_total_paid > 0 THEN
        v_new_estado := 'parcial';
    ELSE
        v_new_estado := 'pendiente';
    END IF;

    UPDATE public.member_charges
    SET monto_pagado = v_total_paid,
        estado = v_new_estado
    WHERE id = v_charge_id;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_payments_recalc_charge ON public.payments;
CREATE TRIGGER trg_payments_recalc_charge
    AFTER INSERT OR UPDATE OR DELETE ON public.payments
    FOR EACH ROW
    EXECUTE FUNCTION public.recalculate_charge_balance();

-- ============================================================================
-- 7. RLS Estricta de Tesorería y Multas (Presidenta = SOLO LECTURA en pagos)
-- ============================================================================

ALTER TABLE public.fee_concepts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_fines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

-- fee_concepts: socios ven conceptos; SOLO Tesorera/Admin escriben
DROP POLICY IF EXISTS fee_concepts_select_members ON public.fee_concepts;
CREATE POLICY fee_concepts_select_members
    ON public.fee_concepts
    FOR SELECT
    TO authenticated
    USING (public.is_active_member(group_id));

DROP POLICY IF EXISTS fee_concepts_write_treasurer ON public.fee_concepts;
CREATE POLICY fee_concepts_write_treasurer
    ON public.fee_concepts
    FOR ALL
    TO authenticated
    USING (public.is_group_treasurer_or_admin(group_id))
    WITH CHECK (public.is_group_treasurer_or_admin(group_id));

-- member_charges: cada vecino ve SOLO los suyos; Tesorera/Presidenta/Admin ven todos;
-- SOLO Tesorera/Admin escriben directamente
DROP POLICY IF EXISTS member_charges_select_own_or_treasury ON public.member_charges;
CREATE POLICY member_charges_select_own_or_treasury
    ON public.member_charges
    FOR SELECT
    TO authenticated
    USING (
        user_id = auth.uid()
        OR public.can_view_group_treasury(group_id)
    );

DROP POLICY IF EXISTS member_charges_write_treasurer ON public.member_charges;
CREATE POLICY member_charges_write_treasurer
    ON public.member_charges
    FOR ALL
    TO authenticated
    USING (public.is_group_treasurer_or_admin(group_id))
    WITH CHECK (public.is_group_treasurer_or_admin(group_id));

-- payments: cada vecino ve SOLO sus pagos; Presidenta SOLO LECTURA;
-- INSERT/UPDATE/DELETE EXCLUSIVO Tesorera y Admin
DROP POLICY IF EXISTS payments_select_own_or_treasury ON public.payments;
CREATE POLICY payments_select_own_or_treasury
    ON public.payments
    FOR SELECT
    TO authenticated
    USING (
        user_id = auth.uid()
        OR public.can_view_group_treasury(group_id)
    );

DROP POLICY IF EXISTS payments_write_treasurer_only ON public.payments;
CREATE POLICY payments_write_treasurer_only
    ON public.payments
    FOR ALL
    TO authenticated
    USING (public.is_group_treasurer_or_admin(group_id))
    WITH CHECK (public.is_group_treasurer_or_admin(group_id));

-- attendance_fines: propio vecino ve sus multas aprobadas; Tesorera/Presidenta/Admin ven todas
DROP POLICY IF EXISTS fines_select_policy ON public.attendance_fines;
CREATE POLICY fines_select_policy
    ON public.attendance_fines
    FOR SELECT
    TO authenticated
    USING (
        (user_id = auth.uid() AND estado IN ('aprobada', 'exonerada'))
        OR public.can_view_group_treasury(group_id)
    );

DROP POLICY IF EXISTS fines_insert_treasurer ON public.attendance_fines;
CREATE POLICY fines_insert_treasurer
    ON public.attendance_fines
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_group_treasurer_or_admin(group_id));

DROP POLICY IF EXISTS fines_update_president_or_admin ON public.attendance_fines;
CREATE POLICY fines_update_president_or_admin
    ON public.attendance_fines
    FOR UPDATE
    TO authenticated
    USING (public.is_group_president_or_admin(group_id))
    WITH CHECK (public.is_group_president_or_admin(group_id));

-- ============================================================================
-- 8. RPCs de Tesorería, Estado de Cuenta, Proyectos y Multas por Inasistencia
-- ============================================================================

-- Generar cargos masivos para todos los socios activos (y fichas activas no vinculadas del padrón)
CREATE OR REPLACE FUNCTION public.generate_charges_for_concept(p_fee_concept_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_concept public.fee_concepts%ROWTYPE;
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

    -- 1. Socios activos con cuenta en la app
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
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_count_part = ROW_COUNT;
    v_inserted := v_inserted + v_count_part;

    -- 2. Vecinos del padrón oficial que aún no han creado cuenta en la app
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
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_count_part = ROW_COUNT;
    v_inserted := v_inserted + v_count_part;

    RETURN v_inserted;
END;
$$;

-- Registrar pago de un vecino: EXCLUSIVO Tesorera o Admin (Presidenta BLOQUEADA)
CREATE OR REPLACE FUNCTION public.register_member_payment(
    p_charge_id uuid,
    p_monto numeric,
    p_metodo text DEFAULT 'efectivo',
    p_nro_operacion text DEFAULT NULL,
    p_observacion text DEFAULT NULL
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_charge public.member_charges%ROWTYPE;
    v_recibo text;
    v_payment public.payments%ROWTYPE;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión'
            USING ERRCODE = '28000';
    END IF;

    SELECT * INTO v_charge
    FROM public.member_charges
    WHERE id = p_charge_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'CHARGE_NOT_FOUND: El cargo indicado no existe'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_group_treasurer_or_admin(v_charge.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN_TREASURER_ONLY: Solo la Tesorera o el Administrador pueden registrar cobros'
            USING ERRCODE = '42501';
    END IF;

    IF v_charge.estado IN ('pagado', 'exonerado', 'anulado') THEN
        RAISE EXCEPTION 'CHARGE_CLOSED: Este cargo ya se encuentra %', v_charge.estado
            USING ERRCODE = 'P0001';
    END IF;

    IF p_monto IS NULL OR p_monto <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT: El monto debe ser mayor a 0'
            USING ERRCODE = '22023';
    END IF;

    v_recibo := 'BH-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substring(gen_random_uuid()::text, 1, 6));

    INSERT INTO public.payments (
        group_id, charge_id, user_id, roster_id, monto, metodo,
        nro_operacion, recibo_numero, observacion, registrado_por
    )
    VALUES (
        v_charge.group_id, v_charge.id, v_charge.user_id, v_charge.roster_id, p_monto, p_metodo,
        NULLIF(btrim(COALESCE(p_nro_operacion, '')), ''), v_recibo,
        NULLIF(btrim(COALESCE(p_observacion, '')), ''), v_actor
    )
    RETURNING * INTO v_payment;

    RETURN v_payment;
END;
$$;

-- Proponer multas por inasistencia para una reunión: Tesorera o Admin
CREATE OR REPLACE FUNCTION public.propose_attendance_fines(
    p_meeting_id uuid,
    p_monto numeric,
    p_motivo text DEFAULT 'Inasistencia a reunión convocada'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_meeting public.meetings%ROWTYPE;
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

    IF p_monto IS NULL OR p_monto <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT: El monto de la multa debe ser mayor a 0'
            USING ERRCODE = '22023';
    END IF;

    -- Inserta multa propuesta para cada socio activo que NO tiene asistio = true en esa reunión
    INSERT INTO public.attendance_fines (
        group_id, meeting_id, user_id, roster_id, monto, motivo, estado, propuesta_por
    )
    SELECT
        v_meeting.group_id,
        v_meeting.id,
        m.user_id,
        r.id,
        p_monto,
        COALESCE(NULLIF(btrim(p_motivo), ''), 'Inasistencia a reunión: ' || v_meeting.titulo),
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

-- Aprobar o exonerar multa por inasistencia: EXCLUSIVO Presidenta o Admin
-- Al aprobarla, se genera automáticamente el cargo en member_charges (Estado de Cuenta)
CREATE OR REPLACE FUNCTION public.review_attendance_fine(
    p_fine_id uuid,
    p_decision text,
    p_observacion text DEFAULT NULL
)
RETURNS public.attendance_fines
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_fine public.attendance_fines%ROWTYPE;
    v_meeting_title text;
BEGIN
    IF p_decision NOT IN ('aprobada', 'exonerada', 'rechazada') THEN
        RAISE EXCEPTION 'INVALID_DECISION: Decisión inválida (use aprobada, exonerada o rechazada)'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_fine
    FROM public.attendance_fines
    WHERE id = p_fine_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'FINE_NOT_FOUND: La multa indicada no existe'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_group_president_or_admin(v_fine.group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN_PRESIDENT_ONLY: Solo la Presidenta o el Administrador pueden aprobar o exonerar multas'
            USING ERRCODE = '42501';
    END IF;

    UPDATE public.attendance_fines
    SET estado = p_decision,
        aprobada_por = v_actor,
        aprobada_at = now(),
        observacion_revision = NULLIF(btrim(COALESCE(p_observacion, '')), '')
    WHERE id = v_fine.id
    RETURNING * INTO v_fine;

    IF p_decision = 'aprobada' THEN
        SELECT titulo INTO v_meeting_title FROM public.meetings WHERE id = v_fine.meeting_id;

        INSERT INTO public.member_charges (
            group_id, user_id, roster_id, tipo_origen, fine_id,
            descripcion, monto_total, fecha_vencimiento
        )
        VALUES (
            v_fine.group_id,
            v_fine.user_id,
            v_fine.roster_id,
            'multa',
            v_fine.id,
            'Multa por inasistencia — ' || COALESCE(v_meeting_title, 'Reunión'),
            v_fine.monto,
            (now() + interval '15 days')::date
        )
        ON CONFLICT (fine_id) DO NOTHING;
    END IF;

    RETURN v_fine;
END;
$$;

-- Estado de Cuenta individual: cada vecino ve ÚNICAMENTE su propia cuenta
CREATE OR REPLACE FUNCTION public.get_my_account_statement(p_group_id uuid)
RETURNS TABLE (
    charge_id uuid,
    tipo_origen text,
    descripcion text,
    monto_total numeric,
    monto_pagado numeric,
    saldo_pendiente numeric,
    estado text,
    fecha_vencimiento date,
    created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_active_member(p_group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Debes ser socio activo del grupo'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        mc.id AS charge_id,
        mc.tipo_origen,
        mc.descripcion,
        mc.monto_total,
        mc.monto_pagado,
        GREATEST(mc.monto_total - mc.monto_pagado, 0) AS saldo_pendiente,
        mc.estado,
        mc.fecha_vencimiento,
        mc.created_at
    FROM public.member_charges mc
    WHERE mc.group_id = p_group_id
      AND mc.user_id = auth.uid()
      AND mc.estado <> 'anulado'
    ORDER BY
        CASE mc.estado
            WHEN 'pendiente' THEN 1
            WHEN 'parcial' THEN 2
            ELSE 3
        END,
        mc.fecha_vencimiento NULLS LAST,
        mc.created_at DESC;
END;
$$;

-- Avance de proyectos y recaudación global por proyecto (visible para TODOS los socios)
CREATE OR REPLACE FUNCTION public.get_group_projects_progress(p_group_id uuid)
RETURNS TABLE (
    project_id uuid,
    titulo text,
    categoria text,
    descripcion text,
    estado text,
    avance_porcentaje integer,
    meta_recaudacion numeric,
    recaudado_cuotas numeric,
    monto_recaudado_manual numeric,
    total_recaudado numeric,
    porcentaje_recaudacion integer,
    hitos_totales bigint,
    hitos_completados bigint,
    updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_active_member(p_group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo socios activos pueden consultar los proyectos del grupo'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        pr.id AS project_id,
        pr.titulo,
        pr.categoria,
        pr.descripcion,
        pr.estado,
        pr.avance_porcentaje,
        pr.meta_recaudacion,
        COALESCE(cuotas.recaudado, 0) AS recaudado_cuotas,
        pr.monto_recaudado_manual,
        (COALESCE(cuotas.recaudado, 0) + pr.monto_recaudado_manual) AS total_recaudado,
        CASE
            WHEN pr.meta_recaudacion > 0 THEN
                LEAST(100, ROUND(((COALESCE(cuotas.recaudado, 0) + pr.monto_recaudado_manual) / pr.meta_recaudacion) * 100)::integer)
            ELSE 0
        END AS porcentaje_recaudacion,
        COALESCE(hitos.total_hitos, 0) AS hitos_totales,
        COALESCE(hitos.completados, 0) AS hitos_completados,
        pr.updated_at
    FROM public.projects pr
    LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(mc.monto_pagado), 0) AS recaudado
        FROM public.fee_concepts fc
        JOIN public.member_charges mc ON mc.fee_concept_id = fc.id
        WHERE fc.project_id = pr.id
          AND mc.estado <> 'anulado'
    ) cuotas ON true
    LEFT JOIN LATERAL (
        SELECT
            count(*) AS total_hitos,
            count(*) FILTER (WHERE pm.estado = 'completado') AS completados
        FROM public.project_milestones pm
        WHERE pm.project_id = pr.id
    ) hitos ON true
    WHERE pr.group_id = p_group_id
    ORDER BY pr.updated_at DESC;
END;
$$;

-- ============================================================================
-- 9. Reglas de Reuniones (convoca Presidenta/Admin) y Triple Aprobación de Actas
-- ============================================================================

-- Solo Presidenta y Admin convocan reuniones
DROP POLICY IF EXISTS meetings_insert_board ON public.meetings;
DROP POLICY IF EXISTS meetings_insert_president_or_admin ON public.meetings;
CREATE POLICY meetings_insert_president_or_admin
    ON public.meetings
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_group_president_or_admin(group_id));

-- Agregar aprobación de Tesorera a minutes
ALTER TABLE public.minutes
    ADD COLUMN IF NOT EXISTS aprobada_tesorero_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS aprobada_tesorero_at timestamptz;

COMMENT ON COLUMN public.minutes.aprobada_tesorero_por IS 'Usuario que registró el visto bueno del rol Tesorera.';
COMMENT ON COLUMN public.minutes.aprobada_tesorero_at IS 'Fecha/hora de confirmación de la Tesorera sobre la versión vigente del acta.';

-- Actualizar trigger de reinicio al editar acta para incluir aprobada_tesorero_*
CREATE OR REPLACE FUNCTION public.reset_minute_approvals_on_edit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.contenido IS DISTINCT FROM OLD.contenido
       OR NEW.resumen_estructurado IS DISTINCT FROM OLD.resumen_estructurado THEN
        NEW.aprobada_presidente_por := NULL;
        NEW.aprobada_presidente_at := NULL;
        NEW.aprobada_secretario_por := NULL;
        NEW.aprobada_secretario_at := NULL;
        NEW.aprobada_tesorero_por := NULL;
        NEW.aprobada_tesorero_at := NULL;
        NEW.aprobada_por := NULL;
        NEW.aprobada_at := NULL;
        NEW.pdf_path := NULL;

        IF NEW.hash_sha256 IS NOT DISTINCT FROM OLD.hash_sha256 THEN
            NEW.hash_sha256 := NULL;
        END IF;

        IF OLD.estado IN ('aprobada', 'asentada_en_libro') THEN
            NEW.estado := 'revision';
        END IF;
    ELSE
        IF auth.uid() IS NOT NULL
           AND current_setting('app.allow_minute_approval_update', true) IS DISTINCT FROM 'true'
           AND (
               NEW.aprobada_presidente_por IS DISTINCT FROM OLD.aprobada_presidente_por
               OR NEW.aprobada_presidente_at IS DISTINCT FROM OLD.aprobada_presidente_at
               OR NEW.aprobada_secretario_por IS DISTINCT FROM OLD.aprobada_secretario_por
               OR NEW.aprobada_secretario_at IS DISTINCT FROM OLD.aprobada_secretario_at
               OR NEW.aprobada_tesorero_por IS DISTINCT FROM OLD.aprobada_tesorero_por
               OR NEW.aprobada_tesorero_at IS DISTINCT FROM OLD.aprobada_tesorero_at
           ) THEN
            RAISE EXCEPTION 'APPROVAL_VIA_RPC_ONLY: Usa confirm_minute_by_role para confirmar el acta.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- Actualizar confirm_minute_by_role para soportar presidente, secretario, tesorero
-- y administración por superadmin según groups.actas_roles_aprobacion
CREATE OR REPLACE FUNCTION public.confirm_minute_by_role(
    p_minute_id uuid,
    p_as_role text DEFAULT NULL
)
RETURNS public.minutes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_minute public.minutes%ROWTYPE;
    v_group_id uuid;
    v_required_roles text[];
    v_user_role text;
    v_target_role text;
    v_now timestamptz := now();
    v_pres_por uuid;
    v_pres_at timestamptz;
    v_sec_por uuid;
    v_sec_at timestamptz;
    v_tes_por uuid;
    v_tes_at timestamptz;
    v_all_approved boolean := true;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión para confirmar un acta'
            USING ERRCODE = '28000';
    END IF;

    SELECT min.* INTO v_minute
    FROM public.minutes min
    WHERE min.id = p_minute_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MINUTE_NOT_FOUND: El acta indicada no existe'
            USING ERRCODE = 'P0002';
    END IF;

    SELECT mtg.group_id, g.actas_roles_aprobacion
    INTO v_group_id, v_required_roles
    FROM public.meetings mtg
    JOIN public.groups g ON g.id = mtg.group_id
    WHERE mtg.id = v_minute.meeting_id;

    SELECT m.rol INTO v_user_role
    FROM public.memberships m
    WHERE m.group_id = v_group_id
      AND m.user_id = v_user_id
      AND m.estado = 'activo';

    IF v_user_role NOT IN ('admin', 'presidente', 'secretario', 'tesorero') THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo Presidenta, Secretaria, Tesorera o Superadmin pueden confirmar actas'
            USING ERRCODE = '42501';
    END IF;

    IF v_user_role = 'admin' THEN
        IF p_as_role IN ('presidente', 'secretario', 'tesorero') THEN
            v_target_role := p_as_role;
        ELSE
            v_target_role := 'presidente';
        END IF;
    ELSE
        v_target_role := v_user_role;
    END IF;

    v_pres_por := v_minute.aprobada_presidente_por;
    v_pres_at  := v_minute.aprobada_presidente_at;
    v_sec_por  := v_minute.aprobada_secretario_por;
    v_sec_at   := v_minute.aprobada_secretario_at;
    v_tes_por  := v_minute.aprobada_tesorero_por;
    v_tes_at   := v_minute.aprobada_tesorero_at;

    IF v_target_role = 'presidente' THEN
        v_pres_por := v_user_id;
        v_pres_at  := v_now;
    ELSIF v_target_role = 'secretario' THEN
        v_sec_por := v_user_id;
        v_sec_at  := v_now;
    ELSIF v_target_role = 'tesorero' THEN
        v_tes_por := v_user_id;
        v_tes_at  := v_now;
    END IF;

    IF ('presidente' = ANY(v_required_roles)) AND v_pres_at IS NULL THEN
        v_all_approved := false;
    END IF;
    IF ('secretario' = ANY(v_required_roles)) AND v_sec_at IS NULL THEN
        v_all_approved := false;
    END IF;
    IF ('tesorero' = ANY(v_required_roles)) AND v_tes_at IS NULL THEN
        v_all_approved := false;
    END IF;

    PERFORM set_config('app.allow_minute_approval_update', 'true', true);

    UPDATE public.minutes
    SET aprobada_presidente_por = v_pres_por,
        aprobada_presidente_at  = v_pres_at,
        aprobada_secretario_por = v_sec_por,
        aprobada_secretario_at  = v_sec_at,
        aprobada_tesorero_por   = v_tes_por,
        aprobada_tesorero_at    = v_tes_at,
        aprobada_por = CASE WHEN v_all_approved THEN v_user_id ELSE aprobada_por END,
        aprobada_at  = CASE WHEN v_all_approved THEN v_now ELSE aprobada_at END,
        estado = CASE
            WHEN v_all_approved THEN 'aprobada'
            WHEN estado = 'borrador' THEN 'revision'
            ELSE estado
        END
    WHERE id = v_minute.id
    RETURNING * INTO v_minute;

    RETURN v_minute;
END;
$$;

-- Permisos de ejecución para RPCs nuevas
GRANT EXECUTE ON FUNCTION public.get_group_directory(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_group_member(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_role(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.link_my_account_with_roster(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_charges_for_concept(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_member_payment(uuid, numeric, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.propose_attendance_fines(uuid, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_attendance_fine(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_account_statement(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_group_projects_progress(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_minute_by_role(uuid, text) TO authenticated;
