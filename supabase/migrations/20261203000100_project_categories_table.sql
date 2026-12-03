-- ============================================================================
-- Migración v2.1 (Aditiva / Expand-Only):
-- Categorías dinámicas de proyectos administradas exclusivamente por rol admin
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.project_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    slug text NOT NULL,
    nombre text NOT NULL,
    activo boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT project_categories_group_slug_unique UNIQUE (group_id, slug)
);

COMMENT ON TABLE public.project_categories IS 'Categorías configurables de proyectos por asociación (gestión exclusiva de admin).';

CREATE INDEX IF NOT EXISTS idx_project_categories_group
    ON public.project_categories (group_id, activo, nombre);

ALTER TABLE public.project_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_categories_select_members ON public.project_categories;
CREATE POLICY project_categories_select_members
    ON public.project_categories
    FOR SELECT
    TO authenticated
    USING (public.is_active_member(group_id));

DROP POLICY IF EXISTS project_categories_write_admin_only ON public.project_categories;
CREATE POLICY project_categories_write_admin_only
    ON public.project_categories
    FOR ALL
    TO authenticated
    USING (public.is_group_admin(group_id))
    WITH CHECK (public.is_group_admin(group_id));

-- Liberar CHECK fijo en public.projects.categoria para aceptar categorías dinámicas
DO $$
DECLARE
    v_constraint_name text;
BEGIN
    FOR v_constraint_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.projects'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%categoria%'
    LOOP
        EXECUTE format('ALTER TABLE public.projects DROP CONSTRAINT %I', v_constraint_name);
    END LOOP;

    ALTER TABLE public.projects
        ADD CONSTRAINT projects_categoria_nonempty_check
        CHECK (char_length(btrim(categoria)) > 0);
END $$;

-- Precargar las 7 categorías base para todos los grupos existentes (idempotente)
INSERT INTO public.project_categories (group_id, slug, nombre)
SELECT g.id, c.slug, c.nombre
FROM public.groups g
CROSS JOIN (
    VALUES
        ('agua', 'Agua potable'),
        ('luz', 'Alumbrado / Luz'),
        ('pistas', 'Pistas y veredas'),
        ('seguridad', 'Seguridad'),
        ('legal', 'Trámite legal'),
        ('infraestructura', 'Infraestructura'),
        ('otro', 'Otro')
) AS c(slug, nombre)
ON CONFLICT (group_id, slug) DO NOTHING;
