-- Independent, read-only reconciliation of Shopee expectations with existing receipts.
-- No triggers or writes on orders, returns, batches, inventory or accounting.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.ecommerce_reconciliation_sync (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    lease uuid,
    lease_until timestamptz,
    last_started_at timestamptz,
    last_success_at timestamptz,
    last_error text
);
INSERT INTO public.ecommerce_reconciliation_sync(id) VALUES(true);

CREATE TABLE public.ecommerce_return_sources (
    id uuid PRIMARY KEY, -- Stable Notion page ID, NOT tracking code (duplicates must be visible).
    order_code text NOT NULL CHECK(length(order_code)<=1000),
    tracking_code text NOT NULL CHECK(length(tracking_code)<=1000),
    shop text NOT NULL CHECK(length(shop)<=1000),
    marketplace_status text NOT NULL CHECK(length(marketplace_status)<=1000),
    shipping_status text NOT NULL CHECK(length(shipping_status)<=1000),
    source_followup text NOT NULL CHECK(length(source_followup)<=1000),
    detected_at timestamptz,
    source_updated_at timestamptz,
    source_missing boolean NOT NULL DEFAULT false,
    synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.ecommerce_reconciliation_events (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id uuid NOT NULL UNIQUE, -- Client-stable request ID: safe retry after lost HTTP response.
    case_key text NOT NULL CHECK(case_key ~ '^(notion|pos):[0-9a-fA-F-]{36}$'),
    status text NOT NULL CHECK(status IN ('open','contacted','waiting','resolved')),
    note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 2000),
    actor_id uuid NOT NULL REFERENCES public.employees(id),
    actor_name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_ecommerce_reconciliation_events_case ON public.ecommerce_reconciliation_events(case_key, sequence DESC);

ALTER TABLE public.ecommerce_reconciliation_sync ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ecommerce_return_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ecommerce_reconciliation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ecommerce_reconciliation_sync, public.ecommerce_return_sources, public.ecommerce_reconciliation_events FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.ecommerce_reconciliation_events_sequence_seq FROM PUBLIC, anon, authenticated, service_role;
-- Access exclusively through narrowly scoped RPCs; no public/direct table writes.

CREATE FUNCTION public.can_access_ecommerce_reconciliation()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT EXISTS(SELECT 1 FROM public.employees e WHERE e.auth_user_id=auth.uid() AND e.status='active'
        AND (e.role='admin' OR coalesce(e.permissions,'[]'::jsonb) ? 'access_invoices'
            OR (coalesce(e.permissions,'[]'::jsonb)='[]'::jsonb AND e.role IN ('manager','staff'))));
$$;

CREATE FUNCTION public.begin_ecommerce_reconciliation_sync()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_lease uuid := gen_random_uuid();
BEGIN
    -- Shared lease and cooldown across manual and cron callers / serverless replicas.
    UPDATE public.ecommerce_reconciliation_sync
       SET lease=v_lease, lease_until=now()+interval '2 minutes', last_started_at=now()
     WHERE id AND (lease_until IS NULL OR lease_until<now())
       AND (last_started_at IS NULL OR last_started_at<now()-interval '1 minute');
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN v_lease;
END; $$;

CREATE FUNCTION public.finish_ecommerce_reconciliation_sync(p_lease uuid, p_rows jsonb, p_error text DEFAULT NULL)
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
    -- Only after a complete scan. Retain removed/archived rows for review and their history.
    UPDATE public.ecommerce_return_sources SET source_missing=true;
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

CREATE FUNCTION public.get_ecommerce_reconciliation()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    IF public.can_access_ecommerce_reconciliation() IS NOT TRUE THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
    -- ponytail: one consistent snapshot for <=10000 cases; fail explicitly above this ceiling,
    -- then replace with server-side matching/pagination. Never use the legacy 200-return limit.
    IF (SELECT count(*) FROM public.ecommerce_return_sources)>10000
       OR (SELECT count(*) FROM public.ecommerce_returns WHERE lower(btrim(ecommerce_platform))='shopee')>10000 THEN
        RAISE EXCEPTION 'RECONCILIATION_LIMIT';
    END IF;
    RETURN jsonb_build_object(
        'sync',(SELECT jsonb_build_object('last_success_at',last_success_at,'last_started_at',last_started_at,
            'last_error',last_error,'running',coalesce(lease_until>now(),false)) FROM public.ecommerce_reconciliation_sync WHERE id),
        'sources',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY detected_at DESC NULLS LAST,id) FROM public.ecommerce_return_sources s),'[]'::jsonb),
        'receipts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'return_code',r.return_code,
            'ecommerce_platform',r.ecommerce_platform,'tracking_code',r.tracking_code,'status',r.status,
            'received_at',r.received_at,'created_by_name',r.created_by_name,'note',r.note,
            'cancelled_at',r.cancelled_at,'cancellation_reason',r.cancellation_reason) ORDER BY r.received_at DESC,r.id)
            FROM public.ecommerce_returns r WHERE lower(btrim(r.ecommerce_platform))='shopee'),'[]'::jsonb),
        'events',coalesce((SELECT jsonb_agg(to_jsonb(e)) FROM (SELECT DISTINCT ON(case_key) *
            FROM public.ecommerce_reconciliation_events ORDER BY case_key,sequence DESC) e),'[]'::jsonb)
    );
END; $$;

CREATE FUNCTION public.get_ecommerce_reconciliation_detail(p_case_key text, p_before bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_code text; v_related_keys text[];
BEGIN
    IF public.can_access_ecommerce_reconciliation() IS NOT TRUE THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
    IF split_part(p_case_key,':',1)='notion' THEN
        SELECT tracking_code INTO v_code FROM public.ecommerce_return_sources WHERE id=split_part(p_case_key,':',2)::uuid;
    ELSIF split_part(p_case_key,':',1)='pos' THEN
        SELECT tracking_code INTO v_code FROM public.ecommerce_returns WHERE id=split_part(p_case_key,':',2)::uuid AND lower(btrim(ecommerce_platform))='shopee';
    END IF;
    IF v_code IS NULL THEN RAISE EXCEPTION 'CASE_NOT_FOUND'; END IF;
    SELECT array_agg('pos:'||id::text) INTO v_related_keys FROM public.ecommerce_returns
        WHERE lower(btrim(ecommerce_platform))='shopee' AND regexp_replace(upper(v_code),'[^A-Z0-9]','','g')<>''
        AND regexp_replace(upper(tracking_code),'[^A-Z0-9]','','g')=regexp_replace(upper(v_code),'[^A-Z0-9]','','g');
    v_related_keys := array_append(coalesce(v_related_keys,ARRAY[]::text[]),p_case_key);
    RETURN jsonb_build_object(
        'latest_id',(SELECT id FROM public.ecommerce_reconciliation_events WHERE case_key=p_case_key ORDER BY sequence DESC LIMIT 1),
        'events',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY sequence DESC) FROM (SELECT * FROM public.ecommerce_reconciliation_events
            WHERE case_key=ANY(v_related_keys) AND (p_before IS NULL OR sequence<p_before) ORDER BY sequence DESC LIMIT 50) e),'[]'::jsonb),
        'items',coalesce((SELECT jsonb_agg(jsonb_build_object('return_id',r.id,'product_name',i.product_name,'product_code',i.product_code,
            'batch_number',i.batch_number,'unit_name',i.unit_name,'quantity',i.quantity))
            FROM public.ecommerce_returns r JOIN public.ecommerce_return_items i ON i.ecommerce_return_id=r.id
            WHERE lower(btrim(r.ecommerce_platform))='shopee' AND regexp_replace(upper(v_code),'[^A-Z0-9]','','g')<>''
              AND regexp_replace(upper(r.tracking_code),'[^A-Z0-9]','','g')=regexp_replace(upper(v_code),'[^A-Z0-9]','','g')),'[]'::jsonb)
    );
END; $$;

CREATE FUNCTION public.add_ecommerce_reconciliation_event(p_id uuid,p_case_key text,p_status text,p_note text,p_expected_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_existing public.ecommerce_reconciliation_events; v_latest uuid; v_employee public.employees;
BEGIN
    IF public.can_access_ecommerce_reconciliation() IS NOT TRUE THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
    IF p_id IS NULL OR p_case_key IS NULL OR p_status IS NULL OR p_status NOT IN ('open','contacted','waiting','resolved')
        OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'INVALID_EVENT'; END IF;
    -- Lock the case before compare-and-append; retries use the same ID/body, not a second note.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_case_key,106));
    SELECT * INTO v_employee FROM public.employees WHERE id=public.current_employee_id();
    SELECT * INTO v_existing FROM public.ecommerce_reconciliation_events WHERE id=p_id;
    IF FOUND THEN
        IF v_existing.case_key<>p_case_key OR v_existing.status<>p_status OR v_existing.note<>btrim(p_note) OR v_existing.actor_id<>v_employee.id THEN
            RAISE EXCEPTION 'EVENT_ID_CONFLICT';
        END IF;
        RETURN p_id;
    END IF;
    IF NOT ((split_part(p_case_key,':',1)='notion' AND EXISTS(SELECT 1 FROM public.ecommerce_return_sources WHERE id::text=split_part(p_case_key,':',2)))
        OR (split_part(p_case_key,':',1)='pos' AND EXISTS(SELECT 1 FROM public.ecommerce_returns WHERE id::text=split_part(p_case_key,':',2) AND lower(btrim(ecommerce_platform))='shopee'))) THEN
        RAISE EXCEPTION 'CASE_NOT_FOUND';
    END IF;
    SELECT id INTO v_latest FROM public.ecommerce_reconciliation_events WHERE case_key=p_case_key ORDER BY sequence DESC LIMIT 1;
    IF v_latest IS DISTINCT FROM p_expected_id THEN RAISE EXCEPTION 'EVENT_CHANGED_REFRESH'; END IF;
    INSERT INTO public.ecommerce_reconciliation_events(id,case_key,status,note,actor_id,actor_name)
        VALUES(p_id,p_case_key,p_status,btrim(p_note),v_employee.id,v_employee.name);
    RETURN p_id;
END; $$;

REVOKE ALL ON FUNCTION public.can_access_ecommerce_reconciliation(),public.get_ecommerce_reconciliation(),
    public.get_ecommerce_reconciliation_detail(text,bigint),public.add_ecommerce_reconciliation_event(uuid,text,text,text,uuid),
    public.begin_ecommerce_reconciliation_sync(),public.finish_ecommerce_reconciliation_sync(uuid,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.can_access_ecommerce_reconciliation(),public.get_ecommerce_reconciliation(),
    public.get_ecommerce_reconciliation_detail(text,bigint),public.add_ecommerce_reconciliation_event(uuid,text,text,text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.begin_ecommerce_reconciliation_sync(),public.finish_ecommerce_reconciliation_sync(uuid,jsonb,text) TO service_role;
COMMIT;
