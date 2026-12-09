-- ============================================================================
-- Migración v2.11:
-- Vista de Recaudación y Morosidad por Concepto y Periodo para Vecinos:
-- - Muestra monto pagado + cantidad de vecinos que pagaron (SIN listar nombres
--   de quienes pagaron).
-- - Muestra únicamente los vecinos morosos con su periodo adeudado y saldo.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_concept_collection_summary(
    p_group_id uuid,
    p_year integer DEFAULT NULL,
    p_month integer DEFAULT NULL
)
RETURNS TABLE (
    concept_key text,
    concept_title text,
    tipo text,
    monto_pagado numeric,
    pagados_count integer,
    monto_pendiente numeric,
    morosos_count integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_active_member(p_group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo socios activos pueden consultar el resumen por concepto'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    WITH scoped_charges AS (
        SELECT
            CASE
                WHEN mc.tipo_origen = 'multa' THEN 'multa:all'
                WHEN mc.fee_concept_id IS NOT NULL THEN 'concept:' || mc.fee_concept_id::text
                ELSE 'desc:' || lower(btrim(mc.descripcion))
            END AS c_key,
            CASE
                WHEN mc.tipo_origen = 'multa' THEN 'Multas por Inasistencia'
                ELSE COALESCE(NULLIF(btrim(fc.titulo), ''), mc.descripcion)
            END AS c_title,
            CASE
                WHEN mc.tipo_origen = 'multa' THEN 'Multa'
                WHEN fc.tipo = 'cuota_ordinaria' THEN 'Cuota ordinaria'
                WHEN fc.tipo = 'cuota_extraordinaria' THEN 'Cuota extraordinaria'
                ELSE 'Concepto'
            END AS c_tipo,
            COALESCE(
                mc.user_id::text,
                'r:' || mc.roster_id::text,
                'c:' || mc.id::text
            ) AS subject_key,
            mc.monto_total,
            mc.monto_pagado,
            GREATEST(mc.monto_total - mc.monto_pagado, 0) AS saldo,
            COALESCE(
                mc.fecha_vencimiento,
                (mc.created_at AT TIME ZONE 'America/Lima')::date
            ) AS ref_date
        FROM public.member_charges mc
        LEFT JOIN public.fee_concepts fc ON fc.id = mc.fee_concept_id
        WHERE mc.group_id = p_group_id
          AND mc.estado IN ('pendiente', 'parcial', 'pagado')
    ),
    filtered AS (
        SELECT *
        FROM scoped_charges sc
        WHERE (p_year IS NULL OR EXTRACT(YEAR FROM sc.ref_date)::integer = p_year)
          AND (p_month IS NULL OR EXTRACT(MONTH FROM sc.ref_date)::integer = p_month)
    ),
    per_subject AS (
        SELECT
            f.c_key,
            max(f.c_title) AS c_title,
            max(f.c_tipo) AS c_tipo,
            f.subject_key,
            sum(f.monto_pagado) AS subj_pagado,
            sum(f.saldo) AS subj_saldo
        FROM filtered f
        GROUP BY f.c_key, f.subject_key
    )
    SELECT
        ps.c_key AS concept_key,
        max(ps.c_title) AS concept_title,
        max(ps.c_tipo) AS tipo,
        COALESCE(sum(ps.subj_pagado), 0)::numeric AS monto_pagado,
        count(*) FILTER (WHERE ps.subj_saldo <= 0.001 AND ps.subj_pagado > 0)::integer AS pagados_count,
        COALESCE(sum(ps.subj_saldo), 0)::numeric AS monto_pendiente,
        count(*) FILTER (WHERE ps.subj_saldo > 0.001)::integer AS morosos_count
    FROM per_subject ps
    GROUP BY ps.c_key
    ORDER BY COALESCE(sum(ps.subj_saldo), 0) DESC, max(ps.c_title) ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_concept_delinquents_detail(
    p_group_id uuid,
    p_concept_key text DEFAULT NULL,
    p_year integer DEFAULT NULL,
    p_month integer DEFAULT NULL
)
RETURNS TABLE (
    concept_key text,
    concept_title text,
    tipo text,
    neighbor_key text,
    neighbor_name text,
    lote text,
    periodo_label text,
    monto_total numeric,
    monto_pagado numeric,
    saldo_pendiente numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_active_member(p_group_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Solo socios activos pueden consultar el detalle de morosos'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    WITH scoped AS (
        SELECT
            CASE
                WHEN mc.tipo_origen = 'multa' THEN 'multa:all'
                WHEN mc.fee_concept_id IS NOT NULL THEN 'concept:' || mc.fee_concept_id::text
                ELSE 'desc:' || lower(btrim(mc.descripcion))
            END AS c_key,
            CASE
                WHEN mc.tipo_origen = 'multa' THEN 'Multas por Inasistencia'
                ELSE COALESCE(NULLIF(btrim(fc.titulo), ''), mc.descripcion)
            END AS c_title,
            CASE
                WHEN mc.tipo_origen = 'multa' THEN 'Multa'
                WHEN fc.tipo = 'cuota_ordinaria' THEN 'Cuota ordinaria'
                WHEN fc.tipo = 'cuota_extraordinaria' THEN 'Cuota extraordinaria'
                ELSE 'Concepto'
            END AS c_tipo,
            COALESCE(
                'u:' || mc.user_id::text,
                'r:' || mc.roster_id::text,
                'c:' || mc.id::text
            ) AS n_key,
            COALESCE(
                NULLIF(btrim(r_by_id.apellidos_nombres), ''),
                NULLIF(btrim(r_by_user.apellidos_nombres), ''),
                NULLIF(btrim(prof.nombre), ''),
                'Vecino'
            ) AS n_name,
            COALESCE(
                NULLIF(
                    btrim(concat_ws(' ',
                        CASE WHEN NULLIF(btrim(COALESCE(r_by_id.manzana, r_by_user.manzana)), '') IS NOT NULL
                             THEN 'Mz. ' || btrim(COALESCE(r_by_id.manzana, r_by_user.manzana)) END,
                        CASE WHEN NULLIF(btrim(COALESCE(r_by_id.lote, r_by_user.lote)), '') IS NOT NULL
                             THEN 'Lt. ' || btrim(COALESCE(r_by_id.lote, r_by_user.lote)) END
                    )),
                    ''
                ),
                NULLIF(btrim(prof.direccion_lote), ''),
                ''
            ) AS n_lote,
            COALESCE(
                mc.fecha_vencimiento,
                (mc.created_at AT TIME ZONE 'America/Lima')::date
            ) AS ref_date,
            mc.monto_total,
            mc.monto_pagado,
            GREATEST(mc.monto_total - mc.monto_pagado, 0) AS saldo
        FROM public.member_charges mc
        LEFT JOIN public.fee_concepts fc ON fc.id = mc.fee_concept_id
        LEFT JOIN public.profiles prof ON prof.id = mc.user_id
        LEFT JOIN public.association_roster r_by_id ON r_by_id.id = mc.roster_id
        LEFT JOIN public.association_roster r_by_user
          ON mc.roster_id IS NULL
         AND r_by_user.group_id = mc.group_id
         AND r_by_user.linked_user_id = mc.user_id
         AND r_by_user.estado = 'activo'
        WHERE mc.group_id = p_group_id
          AND mc.estado IN ('pendiente', 'parcial')
          AND (mc.monto_total - mc.monto_pagado) > 0.001
    )
    SELECT
        s.c_key AS concept_key,
        s.c_title AS concept_title,
        s.c_tipo AS tipo,
        s.n_key AS neighbor_key,
        s.n_name AS neighbor_name,
        s.n_lote AS lote,
        to_char(s.ref_date, 'YYYY-MM') AS periodo_label,
        s.monto_total,
        s.monto_pagado,
        s.saldo AS saldo_pendiente
    FROM scoped s
    WHERE (p_concept_key IS NULL OR s.c_key = p_concept_key)
      AND (p_year IS NULL OR EXTRACT(YEAR FROM s.ref_date)::integer = p_year)
      AND (p_month IS NULL OR EXTRACT(MONTH FROM s.ref_date)::integer = p_month)
    ORDER BY s.c_title ASC, s.n_name ASC, s.ref_date ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_concept_collection_summary(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_concept_collection_summary(uuid, integer, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.get_concept_delinquents_detail(uuid, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_concept_delinquents_detail(uuid, text, integer, integer) TO authenticated;
