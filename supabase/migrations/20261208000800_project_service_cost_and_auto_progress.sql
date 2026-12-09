-- ============================================================================
-- Migración v2.16 (Costo del Servicio en Conceptos + Avance Automático):
-- 1. Agrega `costo_servicio` (monto de la cuota o servicio por vecino) a
--    `public.projects` para que quede grabado al crear/editar el concepto.
-- 2. Actualiza `get_group_projects_progress(uuid)` para devolver `costo_servicio`
--    y recalcular `avance_porcentaje` automáticamente en cada consulta:
--    - Si tiene trámites/hitos registrados: % de trámites completados.
--    - Caso contrario, si tiene meta de recaudación > 0: % recaudado vs meta.
--    - Si no tiene ninguno aún: mantiene `pr.avance_porcentaje`.
-- ============================================================================

ALTER TABLE public.projects
    ADD COLUMN IF NOT EXISTS costo_servicio numeric(10, 2) NOT NULL DEFAULT 0
    CHECK (costo_servicio >= 0);

DROP FUNCTION IF EXISTS public.get_group_projects_progress(uuid);

CREATE OR REPLACE FUNCTION public.get_group_projects_progress(p_group_id uuid)
RETURNS TABLE (
    project_id uuid,
    titulo text,
    categoria text,
    descripcion text,
    estado text,
    avance_porcentaje integer,
    meta_recaudacion numeric,
    costo_servicio numeric,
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
        CASE
            WHEN COALESCE(hitos.total_hitos, 0) > 0 THEN
                LEAST(100, ROUND((hitos.completados::numeric / hitos.total_hitos::numeric) * 100)::integer)
            WHEN pr.meta_recaudacion > 0 THEN
                LEAST(100, ROUND(((COALESCE(cuotas.recaudado, 0) + pr.monto_recaudado_manual) / pr.meta_recaudacion) * 100)::integer)
            ELSE pr.avance_porcentaje
        END AS avance_porcentaje,
        pr.meta_recaudacion,
        pr.costo_servicio,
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
    ORDER BY
        CASE pr.estado
            WHEN 'en_ejecucion' THEN 1
            WHEN 'en_tramite' THEN 2
            WHEN 'aprobado' THEN 3
            WHEN 'propuesta' THEN 4
            WHEN 'concluido' THEN 5
            ELSE 6
        END,
        pr.updated_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_group_projects_progress(uuid) TO authenticated;
