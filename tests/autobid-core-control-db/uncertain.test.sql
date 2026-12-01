DO $$
DECLARE admin uuid:='11111111-1111-4111-8111-111111111111'; owner uuid:='22222222-2222-4222-8222-222222222222'; sid uuid:='44444444-4444-4444-8444-444444444444'; owner_sid uuid:='55555555-5555-4555-8555-555555555555'; scope uuid:='77777777-7777-4777-8777-777777777777'; attempt uuid:=gen_random_uuid(); ver bigint; res jsonb;
BEGIN
 -- Move the already-verified completed test claim to an earlier slot.
 UPDATE kits_live_consent_candidate.core_attempt SET slot_ms=slot_ms-300000 WHERE scope_id=scope;
 SELECT control_version INTO ver FROM kits_live_consent_candidate.core_state WHERE scope_id=scope;
 res:=public.kits_autobid_core_control_candidate(admin,sid,ARRAY[admin],scope,'start',gen_random_uuid(),1,ver);IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'start_after_reconsent: %',res;END IF;
 IF NOT public.kits_autobid_core_claim_candidate(scope,attempt,1,ver+1) THEN RAISE EXCEPTION 'claim';END IF;
 IF NOT public.kits_autobid_core_finish_candidate(scope,attempt,'uncertain',600,NULL) THEN RAISE EXCEPTION 'finish_uncertain';END IF;
 res:=public.kits_autobid_core_status_candidate(owner,owner_sid,ARRAY[admin],scope);
 IF res->>'running'<>'false' OR res->'latest'->>'state'<>'uncertain' OR res->>'controlVersion'<>(ver+2)::text THEN RAISE EXCEPTION 'uncertain_status: %',res;END IF;
 IF public.kits_autobid_core_control_candidate(admin,sid,ARRAY[admin],scope,'start',gen_random_uuid(),1,ver+2) IS NOT NULL THEN RAISE EXCEPTION 'uncertain_restart';END IF;
END $$;
