-- ============================================================================
-- Migración v2.18 (Meta Dinámica por Socios Vigentes en Conceptos):
-- 1. Agrega `meta_dinamica boolean NOT NULL DEFAULT false` a `public.projects`.
--    Cuando `meta_dinamica = true`, la meta total NO es fija: se calcula
--    automáticamente según lo facturado en `member_charges` (o `costo_servicio`
--    × socios activos vigentes si aún no se emiten cargos).
-- 2. Actualiza `get_group_projects_progress(uuid)` para devolver `meta_dinamica`
--    y calcular `meta_recaudacion`, `porcentaje_recaudacion` y `avance_porcentaje`
--    de forma dinámica.
-- ============================================================================

ALTER TABLE public.projects
    ADD COLUMN IF NOT EXISTS meta_dinamica boolean NOT NULL DEFAULT false;

-- Activar meta dinámica automáticamente para conceptos de cuota ordinaria mensual
UPDATE public.projects
SET meta_dinamica = true
WHERE lower(categoria) LIKE '%cuota%'
   OR lower(titulo) LIKE '%mantenimiento de socios%';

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
    meta_dinamica boolean,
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
DECLARE
    v_today date := (now() AT TIME ZONE 'America/Lima')::date;
    v_active_roster integer := 0;
BEGIN
    IF NOT public.is_active_member(p_group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo socios activos pueden consultar los proyectos del grupo'
            USING ERRCODE = '42501';
    END IF;

    SELECT count(*)::integer INTO v_active_roster
    FROM public.association_roster r
    WHERE r.group_id = p_group_id
      AND r.estado = 'activo'
      AND r.fecha_desde <= v_today
      AND (r.fecha_hasta IS NULL OR r.fecha_hasta >= v_today);

    RETURN QUERY
    WITH project_calc AS (
        SELECT
            pr.id AS p_id,
            pr.titulo AS p_titulo,
            pr.categoria AS p_categoria,
            pr.descripcion AS p_descripcion,
            pr.estado AS p_estado,
            pr.avance_porcentaje AS p_manual_avance,
            pr.meta_dinamica AS p_meta_dinamica,
            pr.costo_servicio AS p_costo_servicio,
            COALESCE(cuotas.recaudado, 0) AS p_recaudado_cuotas,
            pr.monto_recaudado_manual AS p_recaudado_manual,
            (COALESCE(cuotas.recaudado, 0) + pr.monto_recaudado_manual) AS p_total_recaudado,
            CASE
                WHEN pr.meta_dinamica THEN
                    CASE
                        WHEN COALESCE(cuotas.facturado, 0) > 0 THEN cuotas.facturado
                        ELSE ROUND(pr.costo_servicio * v_active_roster, 2)
                    END
                ELSE pr.meta_recaudacion
            END AS p_effective_meta,
            COALESCE(hitos.total_hitos, 0) AS p_total_hitos,
            COALESCE(hitos.completados, 0) AS p_completados,
            pr.updated_at AS p_updated_at
        FROM public.projects pr
        LEFT JOIN LATERAL (
            SELECT
                COALESCE(SUM(mc.monto_pagado), 0) AS recaudado,
                COALESCE(SUM(mc.monto_total), 0) AS facturado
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
    )
    SELECT
        pc.p_id AS project_id,
        pc.p_titulo AS titulo,
        pc.p_categoria AS categoria,
        pc.p_descripcion AS descripcion,
        pc.p_estado AS estado,
        CASE
            WHEN pc.p_total_hitos > 0 THEN
                LEAST(100, ROUND((pc.p_completados::numeric / pc.p_total_hitos::numeric) * 100)::integer)
            WHEN pc.p_effective_meta > 0 THEN
                LEAST(100, ROUND((pc.p_total_recaudado / pc.p_effective_meta) * 100)::integer)
            ELSE pc.p_manual_avance
        END AS avance_porcentaje,
        pc.p_effective_meta AS meta_recaudacion,
        pc.p_meta_dinamica AS meta_dinamica,
        pc.p_costo_servicio AS costo_servicio,
        pc.p_recaudado_cuotas AS recaudado_cuotas,
        pc.p_recaudado_manual AS monto_recaudado_manual,
        pc.p_total_recaudado AS total_recaudado,
        CASE
            WHEN pc.p_effective_meta > 0 THEN
                LEAST(100, ROUND((pc.p_total_recaudado / pc.p_effective_meta) * 100)::integer)
            ELSE 0
        END AS porcentaje_recaudacion,
        pc.p_total_hitos AS hitos_totales,
        pc.p_completados AS hitos_completados,
        pc.p_updated_at AS updated_at
    FROM project_calc pc
    ORDER BY
        CASE pc.p_estado
            WHEN 'en_ejecucion' THEN 1
            WHEN 'en_tramite' THEN 2
            WHEN 'aprobado' THEN 3
            WHEN 'propuesta' THEN 4
            WHEN 'concluido' THEN 5
            ELSE 6
        END,
        pc.p_updated_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_group_projects_progress(uuid) TO authenticated;
