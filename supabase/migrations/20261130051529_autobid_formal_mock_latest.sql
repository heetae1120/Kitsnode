-- Read-only mock result for an authorized administrator; no bid writer or browser-chosen scope.
BEGIN;
CREATE FUNCTION public.kits_formal_mock_latest(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE authorized jsonb; c kits_autobid_schedule_private.mock_claim%rowtype;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_operators IS NULL OR p_scope IS NULL THEN RETURN NULL; END IF;
 -- The existing timetable RPC checks registry, session, assignment, owner,
 -- active connection and its revision under the production lock order.
 authorized:=public.kits_autobid_mock_timetable(p_actor,p_session,p_operators,p_scope,'load',NULL,NULL,NULL);
 IF authorized->>'ok' IS DISTINCT FROM 'true' OR authorized->>'mode' IS DISTINCT FROM 'shadow' OR authorized->>'execution' IS DISTINCT FROM 'disabled' THEN RETURN NULL; END IF;
 SELECT * INTO c FROM kits_autobid_schedule_private.mock_claim WHERE scope_id=p_scope AND state='recorded' ORDER BY tick_ms DESC LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',true,'mode','shadow','execution','disabled','latest',NULL); END IF;
 IF c.result->>'status' IS DISTINCT FROM 'shadow_only' OR c.result->>'execution' IS DISTINCT FROM 'disabled' OR jsonb_typeof(c.result->'blockers') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('ok',true,'mode','shadow','execution','disabled','latest',jsonb_build_object('tickMs',c.tick_ms,'currentBid',c.result->'currentBid','proposedBid',c.result->'proposedBid','blockers',c.result->'blockers'));
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_mock_latest(uuid,uuid,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_latest(uuid,uuid,uuid[],uuid) TO service_role;
COMMIT;
