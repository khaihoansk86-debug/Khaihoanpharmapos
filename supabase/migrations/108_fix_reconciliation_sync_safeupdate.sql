-- Fix finish_ecommerce_reconciliation_sync for Supabase PostgREST (authenticator role has safeupdate preloaded).
-- Adds an explicit WHERE clause on the source_missing update before upserting current Notion rows.

CREATE OR REPLACE FUNCTION public.finish_ecommerce_reconciliation_sync(p_lease uuid, p_rows jsonb, p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    PERFORM 1 FROM public.ecommerce_reconciliation_sync WHERE id AND lease=p_lease AND lease_until>now() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'SYNC_LEASE_EXPIRED'; END IF;
    IF p_error IS NOT NULL THEN
        UPDATE public.ecommerce_reconciliation_sync SET last_error=left(p_error,100), lease=NULL, lease_until=NULL WHERE id;
        RETURN;
    END IF;
    IF p_rows IS NULL OR jsonb_typeof(p_rows)<>'array' THEN RAISE EXCEPTION 'INVALID_SOURCE_ROWS'; END IF;
    IF jsonb_array_length(p_rows)>5000 OR octet_length(p_rows::text)>8388608 THEN RAISE EXCEPTION 'SOURCE_LIMIT'; END IF;
    UPDATE public.ecommerce_return_sources SET source_missing=true WHERE NOT source_missing;
    INSERT INTO public.ecommerce_return_sources(id,order_code,tracking_code,shop,marketplace_status,shipping_status,source_followup,detected_at,source_updated_at)
    SELECT id,order_code,tracking_code,shop,marketplace_status,shipping_status,source_followup,detected_at,source_updated_at
      FROM jsonb_to_recordset(p_rows) AS r(id uuid,order_code text,tracking_code text,shop text,marketplace_status text,
          shipping_status text,source_followup text,detected_at timestamptz,source_updated_at timestamptz)
    ON CONFLICT(id) DO UPDATE SET order_code=excluded.order_code, tracking_code=excluded.tracking_code,
        shop=excluded.shop, marketplace_status=excluded.marketplace_status, shipping_status=excluded.shipping_status,
        source_followup=excluded.source_followup, detected_at=excluded.detected_at, source_updated_at=excluded.source_updated_at,
        source_missing=false, synced_at=now();
    UPDATE public.ecommerce_reconciliation_sync SET last_success_at=now(), last_error=NULL, lease=NULL, lease_until=NULL WHERE id;
END; $$;

REVOKE ALL ON FUNCTION public.finish_ecommerce_reconciliation_sync(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_ecommerce_reconciliation_sync(uuid, jsonb, text) TO service_role;
