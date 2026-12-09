-- ============================================================================
-- Migración v2.13:
-- RPC `get_group_meetings_overview`: resumen rápido por reunión para listar en
-- la franja izquierda cuántos asistieron, justificaron, faltaron y el estado
-- del acta / PDF.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_group_meetings_overview(p_group_id uuid)
RETURNS TABLE (
    meeting_id uuid,
    asistio_count integer,
    justificada_count integer,
    injustificada_count integer,
    minute_estado text,
    minute_pdf_path text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_active_member(p_group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo socios activos del grupo pueden consultar el resumen de reuniones'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        m.id AS meeting_id,
        COALESCE(att.asistio_cnt, 0)::integer AS asistio_count,
        COALESCE(att.justificada_cnt, 0)::integer AS justificada_count,
        COALESCE(att.injustificada_cnt, 0)::integer AS injustificada_count,
        latest_min.estado AS minute_estado,
        latest_min.pdf_path AS minute_pdf_path
    FROM public.meetings m
    LEFT JOIN LATERAL (
        SELECT
            count(*) FILTER (
                WHERE COALESCE(ma.estado_asistencia, CASE WHEN ma.asistio THEN 'asistio' ELSE 'pendiente' END) = 'asistio'
            ) AS asistio_cnt,
            count(*) FILTER (
                WHERE ma.estado_asistencia = 'falta_justificada'
            ) AS justificada_cnt,
            count(*) FILTER (
                WHERE ma.estado_asistencia = 'falta_injustificada'
            ) AS injustificada_cnt
        FROM public.meeting_attendance ma
        WHERE ma.meeting_id = m.id
    ) att ON true
    LEFT JOIN LATERAL (
        SELECT min.estado, min.pdf_path
        FROM public.minutes min
        WHERE min.meeting_id = m.id
        ORDER BY min.created_at DESC
        LIMIT 1
    ) latest_min ON true
    WHERE m.group_id = p_group_id
    ORDER BY m.fecha DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_meetings_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_meetings_overview(uuid) TO authenticated;
