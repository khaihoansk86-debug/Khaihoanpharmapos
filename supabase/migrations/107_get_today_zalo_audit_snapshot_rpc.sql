-- Allow authenticated active PharmaPOS employees to read the daily Zalo
-- inventory audit snapshot (without exposing direct table access or service_role).

CREATE OR REPLACE FUNCTION public.get_zalo_inventory_audit_snapshot(p_date_key DATE DEFAULT NULL)
RETURNS TABLE (
    id UUID,
    date_key DATE,
    sent_at TIMESTAMPTZ,
    due_at TIMESTAMPTZ,
    metadata JSONB,
    tasks JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_target_date DATE := COALESCE(
        p_date_key,
        (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE
    );
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.get_current_employee_profile()) THEN
        RAISE EXCEPTION 'Active employee authentication required' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        s.id,
        s.date_key,
        s.sent_at,
        s.due_at,
        s.metadata,
        s.tasks
    FROM public.zalo_inventory_audit_snapshots s
    WHERE s.date_key = v_target_date
    LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_zalo_inventory_audit_snapshot(DATE)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_zalo_inventory_audit_snapshot(DATE)
    TO authenticated;
