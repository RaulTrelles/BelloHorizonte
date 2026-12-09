-- ============================================================================
-- Migración v2.17 (Alineación de Periodo, Vencimiento y Creación):
-- 1. Agrega `periodo text` (formato YYYY-MM) a `public.fee_concepts`.
-- 2. Backfill de `periodo` para cuotas existentes usando `fecha_vencimiento`
--    o `created_at` en zona horaria America/Lima.
-- 3. Alinea `generate_charges_for_concept`, `get_my_account_statement`,
--    `get_concept_collection_summary` y `get_concept_delinquents_detail`
--    para usar `fc.periodo` de forma consistente en todas las vistas.
-- ============================================================================

ALTER TABLE public.fee_concepts
    ADD COLUMN IF NOT EXISTS periodo text;

ALTER TABLE public.fee_concepts
    DROP CONSTRAINT IF EXISTS fee_concepts_periodo_format_check;

ALTER TABLE public.fee_concepts
    ADD CONSTRAINT fee_concepts_periodo_format_check
    CHECK (periodo IS NULL OR periodo ~ '^\d{4}-(0[1-9]|1[0-2])$');

UPDATE public.fee_concepts
SET periodo = to_char(
    COALESCE(fecha_vencimiento, (created_at AT TIME ZONE 'America/Lima')::date),
    'YYYY-MM'
)
WHERE periodo IS NULL;

-- 1. generate_charges_for_concept: usa periodo o fecha_vencimiento como fecha de vigencia
CREATE OR REPLACE FUNCTION public.generate_charges_for_concept(p_fee_concept_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_concept public.fee_concepts%ROWTYPE;
    v_ref_date date;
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

    v_ref_date := COALESCE(
        v_concept.fecha_vencimiento,
        CASE
            WHEN v_concept.periodo ~ '^\d{4}-(0[1-9]|1[0-2])$'
            THEN (v_concept.periodo || '-01')::date
            ELSE NULL
        END,
        (v_concept.created_at AT TIME ZONE 'America/Lima')::date
    );

    -- 1. Socios activos con cuenta en la app vigentes en la fecha del concepto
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
      AND (
          (
              r.id IS NOT NULL
              AND r.fecha_desde <= v_ref_date
              AND (r.fecha_hasta IS NULL OR r.fecha_hasta >= v_ref_date)
          )
          OR (
              r.id IS NULL
              AND (m.created_at AT TIME ZONE 'America/Lima')::date <= v_ref_date
          )
      )
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_count_part = ROW_COUNT;
    v_inserted := v_inserted + v_count_part;

    -- 2. Vecinos del padrón oficial sin cuenta vigentes en la fecha del concepto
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
      AND r.fecha_desde <= v_ref_date
      AND (r.fecha_hasta IS NULL OR r.fecha_hasta >= v_ref_date)
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_count_part = ROW_COUNT;
    v_inserted := v_inserted + v_count_part;

    RETURN v_inserted;
END;
$$;

-- 2. get_my_account_statement: alinea fecha_referencia con fc.periodo
DROP FUNCTION IF EXISTS public.get_my_account_statement(uuid);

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
    created_at timestamptz,
    fecha_referencia timestamptz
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
        mc.created_at,
        COALESCE(
            mtg.fecha,
            CASE
                WHEN fc.periodo ~ '^\d{4}-(0[1-9]|1[0-2])$'
                THEN (((fc.periodo || '-01')::date)::timestamp AT TIME ZONE 'America/Lima')
                ELSE NULL
            END,
            (fc.fecha_vencimiento::timestamp AT TIME ZONE 'America/Lima'),
            (mc.fecha_vencimiento::timestamp AT TIME ZONE 'America/Lima'),
            fc.created_at,
            mc.created_at
        ) AS fecha_referencia
    FROM public.member_charges mc
    LEFT JOIN public.fee_concepts fc ON fc.id = mc.fee_concept_id
    LEFT JOIN public.attendance_fines af ON af.id = mc.fine_id
    LEFT JOIN public.meetings mtg ON mtg.id = af.meeting_id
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

REVOKE ALL ON FUNCTION public.get_my_account_statement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_account_statement(uuid) TO authenticated;

-- 3. get_concept_collection_summary y get_concept_delinquents_detail: usan fc.periodo primero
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
                CASE
                    WHEN fc.periodo ~ '^\d{4}-(0[1-9]|1[0-2])$'
                    THEN (fc.periodo || '-01')::date
                    ELSE NULL
                END,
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
                CASE
                    WHEN fc.periodo ~ '^\d{4}-(0[1-9]|1[0-2])$'
                    THEN (fc.periodo || '-01')::date
                    ELSE NULL
                END,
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
