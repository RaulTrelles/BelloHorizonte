-- ============================================================================
-- Migración v2.12:
-- Agrega `fecha_referencia` a `get_my_account_statement` para mostrar:
-- - La fecha exacta de la reunión cuando el cargo es una multa.
-- - La fecha del concepto/vencimiento cuando el cargo es una cuota/concepto.
-- ============================================================================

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
