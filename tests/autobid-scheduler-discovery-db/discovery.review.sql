-- ISOLATED REVIEW ONLY. This candidate is not installed or granted to any role.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE kits_exec_review.discovery_clock(id boolean PRIMARY KEY DEFAULT true CHECK(id),last_ms bigint NOT NULL);
REVOKE ALL ON kits_exec_review.discovery_clock FROM PUBLIC,anon,authenticated,service_role;
-- Cursor holds the initial UUID high-water mark and the last scanned UUID.
-- Its caller is trusted; it is not a client-facing authorization token.
CREATE FUNCTION public.kits_exec_discover_review(p_slot bigint,p_cursor text,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n bigint; n_end bigint; previous bigint; high_id uuid; last_id uuid; r record; x jsonb; items jsonb:='[]'::jsonb; scanned int:=0; found_more boolean:=false;
BEGIN
 IF p_slot IS NULL OR p_slot<0 OR p_slot%600000<>0 OR p_limit IS NULL OR p_limit<1 OR p_limit>100 THEN RAISE EXCEPTION 'invalid_discovery_request'; END IF;
 n:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 -- Serialize successful pages; a backwards clock is rejected until caught up.
 INSERT INTO kits_exec_review.discovery_clock(id,last_ms) VALUES(true,n) ON CONFLICT DO NOTHING;
 SELECT last_ms INTO previous FROM kits_exec_review.discovery_clock WHERE id FOR UPDATE;
 IF n<previous OR n<p_slot OR n>=p_slot+60000 OR (n/600000)*600000<>p_slot THEN RAISE EXCEPTION 'discovery_clock_or_slot_invalid'; END IF;
 IF p_cursor IS NULL THEN
  SELECT id INTO high_id FROM kits_live_consent_candidate.rule ORDER BY id DESC LIMIT 1;
 ELSE
  IF p_cursor !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'invalid_discovery_cursor'; END IF;
  high_id:=split_part(p_cursor,'_',1)::uuid;last_id:=split_part(p_cursor,'_',2)::uuid;
  IF last_id>high_id THEN RAISE EXCEPTION 'invalid_discovery_cursor'; END IF;
 END IF;
 IF high_id IS NOT NULL THEN
  FOR r IN SELECT id,revision,account,product FROM kits_live_consent_candidate.rule WHERE id<=high_id AND (last_id IS NULL OR id>last_id) ORDER BY id LIMIT 1001 LOOP
   IF scanned=1000 THEN found_more:=true; EXIT; END IF;
   scanned:=scanned+1;last_id:=r.id;
   -- Reuse claim's owner, connection, consent, rule, gate, time/window and
   -- state checks. Claim repeats all checks before an actual write.
   x:=kits_exec_review.eligible(r.id,r.revision);
   IF x IS NOT NULL AND (x->>'slotMs')::bigint=p_slot
      AND (x->>'before')::int BETWEEN (x->>'min')::int AND (x->'window'->>'maxBid')::int
      AND NOT EXISTS(SELECT 1 FROM kits_exec_review.attempt a WHERE a.account=x->>'account' AND a.product=x->>'product' AND (a.slot_ms=p_slot OR a.state IN ('claimed','sending','consumed','unconfirmed','paused'))) THEN
    items:=items||jsonb_build_array(jsonb_build_object('ruleId',r.id,'ruleVersion',r.revision));
    IF jsonb_array_length(items)=p_limit THEN
     SELECT EXISTS(SELECT 1 FROM kits_live_consent_candidate.rule WHERE id>last_id AND id<=high_id) INTO found_more; EXIT;
    END IF;
   END IF;
  END LOOP;
 END IF;
 -- Scheduler contract forbids empty pages with a cursor. Fail visibly rather
 -- than falsely report completion after bounded scanning of ineligible rows.
 IF found_more AND jsonb_array_length(items)=0 THEN RAISE EXCEPTION 'discovery_scan_limit'; END IF;
 n_end:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF n_end<n OR n_end<previous OR n_end<p_slot OR n_end>=p_slot+60000 OR (n_end/600000)*600000<>p_slot THEN RAISE EXCEPTION 'discovery_clock_or_slot_invalid'; END IF;
 UPDATE kits_exec_review.discovery_clock SET last_ms=n_end WHERE id;
 RETURN jsonb_build_object('slotMs',p_slot,'items',items,'nextCursor',CASE WHEN found_more THEN high_id::text||'_'||last_id::text ELSE NULL END);
END $$;
REVOKE ALL ON FUNCTION public.kits_exec_discover_review(bigint,text,integer) FROM PUBLIC,anon,authenticated,service_role;
