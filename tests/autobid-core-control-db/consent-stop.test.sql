-- Test-only fixture reset after uncertainty scenario; no recovery API is implied.
DELETE FROM kits_live_consent_candidate.core_attempt WHERE scope_id='77777777-7777-4777-8777-777777777777';
DO $$
DECLARE admin uuid:='11111111-1111-4111-8111-111111111111'; owner uuid:='22222222-2222-4222-8222-222222222222'; sid uuid:='44444444-4444-4444-8444-444444444444'; owner_sid uuid:='55555555-5555-4555-8555-555555555555'; scope uuid:='77777777-7777-4777-8777-777777777777'; ver bigint; res jsonb;
BEGIN
 SELECT control_version INTO ver FROM kits_live_consent_candidate.core_state WHERE scope_id=scope;
 res:=public.kits_autobid_core_control_candidate(admin,sid,ARRAY[admin],scope,'start',gen_random_uuid(),1,ver);IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'start'; END IF;
 res:=public.kits_autobid_live_consent_change_candidate(owner,owner_sid,scope,'revoke',gen_random_uuid(),NULL,'autobid-live-draft-v2','f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c');
 IF res->>'ok'<>'true' OR (SELECT running FROM kits_live_consent_candidate.core_state WHERE scope_id=scope) OR (SELECT control_version FROM kits_live_consent_candidate.core_state WHERE scope_id=scope)<>ver+2 THEN RAISE EXCEPTION 'revoke_must_stop'; END IF;
 IF public.kits_autobid_core_claim_candidate(scope,gen_random_uuid(),1,ver+1) THEN RAISE EXCEPTION 'claim_after_revoke'; END IF;
END $$;
