-- ISOLATED REVIEW ONLY: no network, provider writer, scheduler or start control.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE kits_live_consent_candidate.management_gate(id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false);
INSERT INTO kits_live_consent_candidate.management_gate(id) VALUES(true);
-- Same customer/product must not receive competing rules via two connections.
ALTER TABLE kits_live_consent_candidate.rule ADD CONSTRAINT candidate_unique_customer_product UNIQUE(account,product);
-- Synthetic attestation models a future server-side, fresh provider read.
-- No function is provided to mint these attestations and no role has access.
CREATE TABLE kits_live_consent_candidate.target_attestation(id uuid PRIMARY KEY,actor_id uuid NOT NULL,owner_id uuid NOT NULL,connection_id uuid NOT NULL,connection_revision bigint NOT NULL,account text NOT NULL,campaign text NOT NULL,ad_group text NOT NULL,product text NOT NULL,expires_at timestamptz NOT NULL,used_operation uuid);
CREATE TABLE kits_live_consent_candidate.management_event(operation_id uuid PRIMARY KEY,actor_id uuid NOT NULL,owner_id uuid NOT NULL,scope_id uuid NOT NULL,expected_revision bigint NOT NULL,attestation_id uuid NOT NULL,settings jsonb NOT NULL,result_revision bigint NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE kits_live_consent_candidate.management_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.target_attestation ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.management_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_live_consent_candidate.management_gate,kits_live_consent_candidate.target_attestation,kits_live_consent_candidate.management_event FROM PUBLIC,anon,authenticated,service_role;
-- Scope can be offered for consent but never starts or enables an ad write.
CREATE FUNCTION public.kits_autobid_live_rule_save_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_owner uuid,p_connection uuid,p_scope uuid,p_attestation uuid,p_operation uuid,p_expected_revision bigint,p_settings jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE person uuid; c kitsnode_ads_private.connections%rowtype; a kits_live_consent_candidate.target_attestation%rowtype; old kits_live_consent_candidate.rule%rowtype; prev kits_live_consent_candidate.management_event%rowtype; enabled boolean; mn int;mx int;change_amt int; allow_consent boolean; new_rev bigint;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_operators IS NULL OR p_owner IS NULL OR p_connection IS NULL OR p_scope IS NULL OR p_attestation IS NULL OR p_operation IS NULL OR p_expected_revision IS NULL OR p_expected_revision < -1 OR jsonb_typeof(p_settings) IS DISTINCT FROM 'object' OR p_settings-ARRAY['minBid','maxBid','maxChange','windows','allowConsent']<>'{}'::jsonb OR NOT(p_settings ?& ARRAY['minBid','maxBid','maxChange','windows','allowConsent']) OR jsonb_typeof(p_settings->'allowConsent') IS DISTINCT FROM 'boolean' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['minBid','maxBid','maxChange']) k WHERE jsonb_typeof(p_settings->k) IS DISTINCT FROM 'number' OR p_settings->>k !~ '^(0|[1-9][0-9]{0,5})$') THEN RETURN NULL; END IF;
 mn:=(p_settings->>'minBid')::int;mx:=(p_settings->>'maxBid')::int;change_amt:=(p_settings->>'maxChange')::int;allow_consent:=(p_settings->>'allowConsent')::boolean;
 IF mn NOT BETWEEN 50 AND 100000 OR mx NOT BETWEEN mn AND 100000 OR mn%10<>0 OR mx%10<>0 OR change_amt NOT BETWEEN 10 AND 100000 OR change_amt%10<>0 OR NOT kits_live_consent_candidate.valid_windows(p_settings->'windows',mn,mx) THEN RETURN NULL; END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 SELECT g.enabled INTO enabled FROM kits_live_consent_candidate.management_gate g WHERE g.id FOR SHARE;IF enabled IS DISTINCT FROM true THEN RETURN NULL; END IF;
 FOR person IN SELECT DISTINCT x FROM unnest(ARRAY[p_actor,p_owner]) x ORDER BY x LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(person::text,0));
  IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=person) THEN RETURN NULL; END IF;
 END LOOP;
 PERFORM 1 FROM auth.users WHERE id IN (p_actor,p_owner) ORDER BY id FOR UPDATE NOWAIT;
 IF (SELECT count(*) FROM auth.users WHERE id IN (p_actor,p_owner) AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp())) <> (CASE WHEN p_actor=p_owner THEN 1 ELSE 2 END) THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE NOWAIT;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=p_connection AND user_id=p_owner FOR UPDATE NOWAIT;IF NOT FOUND OR c.status<>'read_connected' THEN RETURN NULL;END IF;
 SELECT * INTO old FROM kits_live_consent_candidate.rule WHERE id=p_scope FOR UPDATE NOWAIT;
 IF FOUND AND (old.owner_id<>p_owner OR old.connection_id<>p_connection) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 SELECT * INTO prev FROM kits_live_consent_candidate.management_event WHERE operation_id=p_operation;
 IF FOUND THEN
  IF prev.actor_id<>p_actor OR prev.owner_id<>p_owner OR prev.scope_id<>p_scope OR prev.expected_revision<>p_expected_revision OR prev.attestation_id<>p_attestation OR prev.settings IS DISTINCT FROM p_settings THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','replayed',true,'revision',prev.result_revision);
 END IF;
 IF (old.id IS NULL AND p_expected_revision<>-1) OR (old.id IS NOT NULL AND old.revision<>p_expected_revision) THEN RETURN NULL; END IF;
 SELECT * INTO a FROM kits_live_consent_candidate.target_attestation WHERE id=p_attestation FOR UPDATE NOWAIT;
 IF NOT FOUND OR a.actor_id<>p_actor OR a.owner_id<>p_owner OR a.connection_id<>p_connection OR a.connection_revision<>c.revision OR a.account IS DISTINCT FROM c.customer_id OR a.expires_at<=clock_timestamp() OR a.used_operation IS NOT NULL OR a.campaign !~ '^cmp-[A-Za-z0-9-]{1,96}$' OR a.ad_group !~ '^grp-[A-Za-z0-9-]{1,96}$' OR a.product !~ '^nad-[A-Za-z0-9-]{1,96}$' THEN RETURN NULL; END IF;
 IF old.id IS NULL THEN
  INSERT INTO kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) VALUES(p_scope,p_owner,p_connection,c.revision,a.account,a.campaign,a.ad_group,a.product,mn,mx,change_amt,p_settings->'windows',allow_consent) RETURNING revision INTO new_rev;
 ELSE
  -- Every accepted new setting operation advances revision even for identical
  -- terms; revise timestamp/state only when terms actually change.
  IF ROW(old.connection_revision,old.account,old.campaign,old.ad_group,old.product,old.min_bid,old.max_bid,old.max_change,old.windows,old.active) IS NOT DISTINCT FROM ROW(c.revision,a.account,a.campaign,a.ad_group,a.product,mn,mx,change_amt,p_settings->'windows',allow_consent) THEN RETURN NULL; END IF;
  UPDATE kits_live_consent_candidate.rule SET connection_revision=c.revision,account=a.account,campaign=a.campaign,ad_group=a.ad_group,product=a.product,min_bid=mn,max_bid=mx,max_change=change_amt,windows=p_settings->'windows',active=allow_consent,revision=revision+1 WHERE id=p_scope RETURNING revision INTO new_rev;
 END IF;
 UPDATE kits_live_consent_candidate.target_attestation SET used_operation=p_operation WHERE id=p_attestation;
 INSERT INTO kits_live_consent_candidate.management_event VALUES(p_operation,p_actor,p_owner,p_scope,p_expected_revision,p_attestation,p_settings,new_rev,clock_timestamp());
 RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','replayed',false,'revision',new_rev);
EXCEPTION WHEN lock_not_available OR insufficient_privilege OR invalid_text_representation OR numeric_value_out_of_range OR check_violation OR unique_violation THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_live_rule_save_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_autobid_live_rule_save_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb) TO service_role;
