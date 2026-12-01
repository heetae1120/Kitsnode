DO $$
DECLARE u uuid:='11111111-1111-4111-8111-111111111111'; sid uuid:='22222222-2222-4222-8222-222222222222'; conn uuid:='33333333-3333-4333-8333-333333333333'; scope uuid:='44444444-4444-4444-8444-444444444444'; terms jsonb; stopped jsonb; claim jsonb;
BEGIN
 INSERT INTO auth.users(id,aud) VALUES(u,'authenticated');INSERT INTO auth.sessions(id,user_id) VALUES(sid,u);
 INSERT INTO kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) VALUES(conn,u,'read_connected',1,'123');
 INSERT INTO kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) SELECT scope,u,conn,1,'123','cmp-test','grp-test','nad-test',50,1000,10,jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',1,'mobileRank',2,'maxBid',900) ORDER BY d),true FROM generate_series(0,6) d;
 UPDATE kits_live_consent_candidate.control SET enabled=true;
 terms:=public.kits_autobid_live_consent_view_candidate(u,sid,scope)->'terms';
 PERFORM public.kits_autobid_live_consent_change_candidate(u,sid,scope,'accept',gen_random_uuid(),terms,'autobid-live-draft-v2','f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c');
 INSERT INTO kits_live_consent_candidate.core_state(scope_id,running,rule_revision) VALUES(scope,true,0);
 INSERT INTO kits_exec_review.state(scope_id,running,single_writer_agreement,confirmed_bid) VALUES(scope,true,true,600);
 UPDATE kits_exec_review.gate SET enabled=true;
 stopped:=public.kits_autobid_core_control_candidate(u,sid,ARRAY[]::uuid[],scope,'stop',gen_random_uuid(),NULL,NULL);
 IF stopped->>'ok'<>'true' OR (SELECT running FROM kits_live_consent_candidate.core_state WHERE scope_id=scope) THEN RAISE EXCEPTION 'stop failed'; END IF;
 claim:=public.kits_exec_claim_review(scope,gen_random_uuid(),0,gen_random_uuid());
 IF claim IS NULL THEN RAISE EXCEPTION 'split state did not reproduce'; END IF;
 -- The reverse mismatch is equally unsafe: execution stop updates only its
 -- own state, leaving core claim eligible under an independently enabled gate.
 UPDATE kits_live_consent_candidate.core_state SET running=true WHERE scope_id=scope;
 UPDATE kits_live_consent_candidate.core_gate SET enabled=true;
 stopped:=public.kits_exec_stop_review(scope,u,sid,gen_random_uuid());
 IF stopped->>'stopped'<>'true' OR (SELECT running FROM kits_exec_review.state WHERE scope_id=scope) THEN RAISE EXCEPTION 'execution stop failed'; END IF;
 IF NOT public.kits_autobid_core_claim_candidate(scope,gen_random_uuid(),0,1) THEN RAISE EXCEPTION 'reverse split state did not reproduce'; END IF;
 RAISE NOTICE 'Confirmed both independent stops can leave the other ledger eligible';
END $$;
