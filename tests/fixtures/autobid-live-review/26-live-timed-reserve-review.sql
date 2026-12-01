-- ISOLATED REVIEW CANDIDATE ONLY, requires 22/23/25. DO NOT DEPLOY.
-- This fences timing and delegates authorization/observation to 23. It does
-- not implement provider bid-adjustment or campaign-budget verification.
BEGIN;
CREATE FUNCTION kits_autobid_live_candidate.timed_clock() RETURNS timestamptz
 LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT pg_catalog.clock_timestamp() $$;
REVOKE ALL ON FUNCTION kits_autobid_live_candidate.timed_clock() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kits_autobid_live_candidate.reserve_timed(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_tick_ms bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t timestamptz;started timestamptz;bucket timestamptz;result jsonb;r kits_autobid_live_candidate.rule%rowtype;
BEGIN
 IF p_id IS NULL OR p_rule IS NULL OR p_slot IS NULL OR p_revision IS NULL OR p_tick_ms IS NULL THEN RETURN NULL;END IF;
 t:=kits_autobid_live_candidate.timed_clock();bucket:=pg_catalog.date_bin('10 minutes'::interval,t,'2000-01-01 00:00:00+00'::timestamptz);
 started:=t;
 IF p_tick_ms<>(extract(epoch from bucket)*1000)::bigint OR t>=bucket+interval '1 minute' THEN RETURN NULL;END IF;
 -- A subtransaction rolls back the claim if DB time expires while locks wait.
 BEGIN
  result:=kits_autobid_live_candidate.reserve(p_id,p_rule,p_slot,p_revision);
  IF result IS NULL THEN RETURN NULL;END IF;
  SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule FOR UPDATE;
  t:=kits_autobid_live_candidate.timed_clock();
  IF r.max_bid IS DISTINCT FROM 10000 OR r.max_change IS DISTINCT FROM 50 OR t<started OR t>=bucket+interval '1 minute' THEN RAISE EXCEPTION 'timed_reservation_expired' USING ERRCODE='P0001';END IF;
  RETURN result||jsonb_build_object('tick',p_tick_ms);
 EXCEPTION WHEN raise_exception THEN RETURN NULL;
 END;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_live_candidate.reserve_timed(uuid,uuid,uuid,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON FUNCTION kits_autobid_live_candidate.reserve(uuid,uuid,uuid,bigint) FROM service_role;
GRANT EXECUTE ON FUNCTION kits_autobid_live_candidate.reserve_timed(uuid,uuid,uuid,bigint,bigint) TO service_role;
COMMIT;
