-- ============================================================================
-- Migración v2.10 (Privacidad de Comunicados):
-- - Los comunicados son EXCLUSIVOS para socios activos autenticados del grupo.
-- - Se revoca la lectura anónima/pública (anon) sobre public.announcements.
-- ============================================================================

DO $$
DECLARE
    v_pol text;
BEGIN
    FOR v_pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'announcements'
          AND cmd = 'SELECT'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.announcements', v_pol);
    END LOOP;
END $$;

CREATE POLICY announcements_select_active_members
    ON public.announcements
    FOR SELECT
    TO authenticated
    USING (
        public.is_active_member(group_id)
        AND (
            publicado = true
            OR public.is_group_board_or_admin(group_id)
        )
    );
