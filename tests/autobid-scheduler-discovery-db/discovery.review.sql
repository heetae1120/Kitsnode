-- ISOLATED REVIEW ONLY. This candidate is not installed or granted to any role.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE kits_exec_review.discovery_clock(id boolean PRIMARY KEY DEFAULT true CHECK(id),last_ms bigint NOT NULL);
REVOKE ALL ON kits_exec_review.discovery_clock FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO kits_exec_review.discovery_clock(id,last_ms) VALUES(true,0);
-- Acquire all locks that eligible/guard/canonical would otherwise turn into
-- NULL on NOWAIT conflicts. They remain held through eligible in this transaction.
CREATE FUNCTION kits_exec_review.discovery_lock_scope(p_scope uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE own uuid; conn uuid; locked_conn uuid;
BEGIN
 SELECT owner_id,connection_id INTO own,conn FROM kits_live_consent_candidate.rule WHERE id=p_scope;
 IF own IS NULL THEN RETURN; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended(own::text,0)) THEN RAISE EXCEPTION 'discovery_lock_conflict' USING ERRCODE='55P03'; END IF;
 PERFORM 1 FROM auth.users WHERE id=own FOR UPDATE NOWAIT;
 PERFORM 1 FROM kits_live_consent_candidate.control WHERE id FOR SHARE NOWAIT;
 PERFORM 1 FROM kitsnode_ads_private.connections WHERE id=conn FOR UPDATE NOWAIT;
 SELECT connection_id INTO locked_conn FROM kits_live_consent_candidate.rule WHERE id=p_scope AND owner_id=own FOR UPDATE NOWAIT;
 IF NOT FOUND OR locked_conn IS DISTINCT FROM conn THEN RAISE EXCEPTION 'discovery_scope_changed' USING ERRCODE='40001'; END IF;
 PERFORM 1 FROM kits_live_consent_candidate.consent WHERE scope_id=p_scope FOR SHARE NOWAIT;
 PERFORM 1 FROM kits_live_consent_candidate.core_state WHERE scope_id=p_scope FOR UPDATE NOWAIT;
 PERFORM 1 FROM kits_live_consent_candidate.core_gate WHERE id FOR SHARE NOWAIT;
END $$;
REVOKE ALL ON FUNCTION kits_exec_review.discovery_lock_scope(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- One materialized, immutable membership list per scheduled slot. Capture must
-- use repeatable read so every authority/target read shares the same snapshot.
CREATE TABLE kits_exec_review.discovery_snapshot(id uuid PRIMARY KEY,slot_ms bigint NOT NULL UNIQUE);
CREATE TABLE kits_exec_review.discovery_item(snapshot_id uuid NOT NULL REFERENCES kits_exec_review.discovery_snapshot(id) ON DELETE CASCADE,rule_id uuid NOT NULL,rule_revision bigint NOT NULL,PRIMARY KEY(snapshot_id,rule_id));
REVOKE ALL ON kits_exec_review.discovery_snapshot,kits_exec_review.discovery_item FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.kits_exec_discover_review(p_slot bigint,p_cursor text,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n bigint; n_end bigint; previous bigint; snap uuid; cursor_snap uuid; last_id uuid; r record; x jsonb; items jsonb:='[]'::jsonb; scanned int:=0; returned int:=0; found_more boolean:=false;
BEGIN
 IF current_setting('transaction_isolation') NOT IN ('repeatable read','serializable') THEN RAISE EXCEPTION 'discovery_snapshot_isolation_required'; END IF;
 IF p_slot IS NULL OR p_slot<0 OR p_slot%600000<>0 OR p_limit IS NULL OR p_limit<1 OR p_limit>100 THEN RAISE EXCEPTION 'invalid_discovery_request'; END IF;
 n:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 SELECT last_ms INTO previous FROM kits_exec_review.discovery_clock WHERE id FOR UPDATE NOWAIT;
 IF n<previous OR n<p_slot OR n>=p_slot+60000 OR (n/600000)*600000<>p_slot THEN RAISE EXCEPTION 'discovery_clock_or_slot_invalid'; END IF;
 SELECT id INTO snap FROM kits_exec_review.discovery_snapshot WHERE slot_ms=p_slot;
 IF p_cursor IS NOT NULL THEN
  IF p_cursor !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'invalid_discovery_cursor'; END IF;
  cursor_snap:=split_part(p_cursor,'_',1)::uuid;last_id:=split_part(p_cursor,'_',2)::uuid;
  IF snap IS NULL OR cursor_snap<>snap OR NOT EXISTS(SELECT 1 FROM kits_exec_review.discovery_item WHERE snapshot_id=snap AND rule_id=last_id) THEN RAISE EXCEPTION 'invalid_discovery_cursor'; END IF;
 ELSIF snap IS NULL THEN
  IF (SELECT count(*) FROM (SELECT 1 FROM kits_live_consent_candidate.rule LIMIT 1001) bounded)>1000 THEN RAISE EXCEPTION 'discovery_scan_limit'; END IF;
  snap:=gen_random_uuid();
  INSERT INTO kits_exec_review.discovery_snapshot(id,slot_ms) VALUES(snap,p_slot);
  FOR r IN SELECT id,revision FROM kits_live_consent_candidate.rule ORDER BY id LIMIT 1001 LOOP
   scanned:=scanned+1;IF scanned>1000 THEN RAISE EXCEPTION 'discovery_scan_limit'; END IF;
   PERFORM kits_exec_review.discovery_lock_scope(r.id);
   x:=kits_exec_review.eligible(r.id,r.revision);
   IF x IS NOT NULL AND (x->>'slotMs')::bigint=p_slot
      AND (x->>'before')::int BETWEEN (x->>'min')::int AND (x->'window'->>'maxBid')::int
      AND NOT EXISTS(SELECT 1 FROM kits_exec_review.attempt a WHERE a.account=x->>'account' AND a.product=x->>'product' AND (a.slot_ms=p_slot OR a.state IN ('claimed','sending','consumed','unconfirmed','paused'))) THEN
    INSERT INTO kits_exec_review.discovery_item(snapshot_id,rule_id,rule_revision) VALUES(snap,r.id,r.revision);
   END IF;
  END LOOP;
 END IF;
 FOR r IN SELECT rule_id,rule_revision FROM kits_exec_review.discovery_item WHERE snapshot_id=snap AND (last_id IS NULL OR rule_id>last_id) ORDER BY rule_id LIMIT p_limit+1 LOOP
  IF returned=p_limit THEN found_more:=true;EXIT;END IF;
  returned:=returned+1;last_id:=r.rule_id;
  items:=items||jsonb_build_array(jsonb_build_object('ruleId',r.rule_id,'ruleVersion',r.rule_revision));
 END LOOP;
 n_end:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF n_end<n OR n_end<previous OR n_end<p_slot OR n_end>=p_slot+60000 OR (n_end/600000)*600000<>p_slot THEN RAISE EXCEPTION 'discovery_clock_or_slot_invalid'; END IF;
 UPDATE kits_exec_review.discovery_clock SET last_ms=n_end WHERE id;
 RETURN jsonb_build_object('slotMs',p_slot,'items',items,'nextCursor',CASE WHEN found_more THEN snap::text||'_'||last_id::text ELSE NULL END);
END $$;
REVOKE ALL ON FUNCTION public.kits_exec_discover_review(bigint,text,integer) FROM PUBLIC,anon,authenticated,service_role;
