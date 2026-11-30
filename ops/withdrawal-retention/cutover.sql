-- Staged cutover only. Do not apply before both callers use this RPC, the
-- trusted reviewer is connected, and the confirmed data policy is installed.
BEGIN;
CREATE FUNCTION public.kits_customer_withdraw_reviewed(p_subject uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE registry jsonb;
        operators uuid[];
BEGIN
 IF p_subject IS NULL THEN RETURN 'not_found'; END IF;
 registry := to_jsonb(public.kits_operator_registry_snapshot());
 IF registry->'ready' IS DISTINCT FROM 'true'::jsonb
    OR registry->'version' IS NULL OR (registry->>'version')::bigint < 1
    OR jsonb_typeof(registry->'ids') IS DISTINCT FROM 'array'
 THEN RETURN 'configuration_unavailable'; END IF;
 SELECT array_agg(x::uuid) INTO operators FROM jsonb_array_elements_text(registry->'ids') AS v(x);
 IF coalesce(cardinality(operators),0)=0 OR array_position(operators,NULL) IS NOT NULL
 THEN RETURN 'configuration_unavailable'; END IF;
 RETURN kitsnode_retention_private.finalize_withdrawal(p_subject,operators);
END
$$;
REVOKE ALL ON FUNCTION public.kits_customer_withdraw_reviewed(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.kits_customer_withdraw_reviewed(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.kits_customer_withdraw_direct(uuid,uuid[]) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
