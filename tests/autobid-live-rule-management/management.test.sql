DO $$
DECLARE admin uuid:='11111111-1111-4111-8111-111111111111'; owner uuid:='22222222-2222-4222-8222-222222222222'; other uuid:='33333333-3333-4333-8333-333333333333'; sid uuid:='44444444-4444-4444-8444-444444444444'; owner_sid uuid:='55555555-5555-4555-8555-555555555555'; conn uuid:='66666666-6666-4666-8666-666666666666'; scope uuid:='77777777-7777-4777-8777-777777777777'; proof uuid:='88888888-8888-4888-8888-888888888888'; proof2 uuid:='99999999-9999-4999-8999-999999999999'; op uuid:=gen_random_uuid(); opts uuid[]:=ARRAY[admin]; w jsonb:='[{"day":0,"startMinute":0,"endMinute":1440,"pcRank":1,"mobileRank":2,"maxBid":900}]'; settings jsonb; terms jsonb; res jsonb;
BEGIN
 IF has_function_privilege('authenticated','public.kits_autobid_live_rule_save_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb)','execute') OR NOT has_function_privilege('service_role','public.kits_autobid_live_rule_save_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb)','execute') THEN RAISE EXCEPTION 'privileges'; END IF;
 INSERT INTO auth.users(id,aud) VALUES(admin,'authenticated'),(owner,'authenticated'),(other,'authenticated');INSERT INTO auth.sessions(id,user_id) VALUES(sid,admin),(owner_sid,owner);
 INSERT INTO kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) VALUES(conn,owner,'read_connected',1,'123');
 INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES(admin);
 INSERT INTO kits_live_consent_candidate.target_attestation VALUES(proof,admin,owner,conn,1,'123','cmp-test','grp-test','nad-test',clock_timestamp()+interval '5 minutes',NULL);
 settings:=jsonb_build_object('minBid',50,'maxBid',1000,'maxChange',10,'windows',w,'allowConsent',true);
 IF public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,scope,proof,op,-1,settings) IS NOT NULL THEN RAISE EXCEPTION 'registry_not_ready'; END IF;
 UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true;
 IF public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,scope,proof,op,-1,settings) IS NOT NULL THEN RAISE EXCEPTION 'gate_not_off'; END IF;
 UPDATE kits_live_consent_candidate.management_gate SET enabled=true;
 IF public.kits_autobid_live_rule_save_candidate(other,sid,opts,owner,conn,scope,proof,op,-1,settings) IS NOT NULL OR public.kits_autobid_live_rule_save_candidate(admin,owner_sid,opts,owner,conn,scope,proof,op,-1,settings) IS NOT NULL THEN RAISE EXCEPTION 'wrong_admin_or_session'; END IF;
 IF public.kits_autobid_live_rule_save_candidate(admin,sid,opts,other,conn,scope,proof,op,-1,settings) IS NOT NULL THEN RAISE EXCEPTION 'wrong_owner';END IF;
 IF public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,scope,proof,op,-1,jsonb_set(settings,'{maxChange}','11')) IS NOT NULL THEN RAISE EXCEPTION 'bad_step'; END IF;
 IF public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,scope,proof,op,-1,jsonb_set(settings,'{windows}','[{"day":0}]')) IS NOT NULL THEN RAISE EXCEPTION 'bad_window'; END IF;
 res:=public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,scope,proof,op,-1,settings);IF res->>'ok'<>'true' OR res->>'execution'<>'disabled' OR res->>'revision'<>'0' THEN RAISE EXCEPTION 'create_failed: %',res; END IF;
 IF (public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,scope,proof,op,-1,settings)->>'replayed')<>'true' THEN RAISE EXCEPTION 'idempotency'; END IF;
 IF public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,gen_random_uuid(),proof,gen_random_uuid(),-1,settings) IS NOT NULL THEN RAISE EXCEPTION 'proof_reuse'; END IF;
 UPDATE kits_live_consent_candidate.control SET enabled=true;
 terms:=public.kits_autobid_live_consent_view_candidate(owner,owner_sid,scope)->'terms';
 IF (public.kits_autobid_live_consent_change_candidate(owner,owner_sid,scope,'accept',gen_random_uuid(),terms,'autobid-live-draft-v2','f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c')->>'ok')<>'true' THEN RAISE EXCEPTION 'consent_failed'; END IF;
 IF NOT public.kits_autobid_live_consent_guard_candidate(scope,0) THEN RAISE EXCEPTION 'guard_failed';END IF;
 INSERT INTO kits_live_consent_candidate.target_attestation VALUES(proof2,admin,owner,conn,1,'123','cmp-test','grp-test','nad-test',clock_timestamp()+interval '5 minutes',NULL);
 res:=public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,scope,proof2,gen_random_uuid(),0,jsonb_set(settings,'{maxChange}','20'));IF res->>'revision'<>'1' OR public.kits_autobid_live_consent_guard_candidate(scope,0) OR public.kits_autobid_live_consent_guard_candidate(scope,1) THEN RAISE EXCEPTION 'change_must_require_reconsent'; END IF;
 UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=sid;
 IF public.kits_autobid_live_rule_save_candidate(admin,sid,opts,owner,conn,scope,proof2,gen_random_uuid(),1,settings) IS NOT NULL THEN RAISE EXCEPTION 'expired_session'; END IF;
END $$;
