-- ============================================================================
-- Migración v2.21 (Visibilidad de Actas y Acuerdos para Socios Activos):
-- Permite que cualquier socio activo (`is_active_member`) pueda consultar
-- las actas (`borrador`, `revision`, `aprobada`, `asentada_en_libro`) y sus
-- acuerdos en modo lectura, manteniendo la edición exclusiva para Directiva.
-- ============================================================================

DROP POLICY IF EXISTS minutes_select_member_or_board ON public.minutes;

CREATE POLICY minutes_select_member_or_board
    ON public.minutes
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.meetings m
            WHERE m.id = minutes.meeting_id
              AND (
                  public.is_group_board_or_admin(m.group_id)
                  OR public.is_active_member(m.group_id)
              )
        )
    );
