-- ISOLATED REVIEW ONLY. No provisioning RPC, scheduler, sender or production grant.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA kits_live_consent_candidate;
REVOKE ALL ON SCHEMA kits_live_consent_candidate FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE kits_live_consent_candidate.control(id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false);
INSERT INTO kits_live_consent_candidate.control(id) VALUES(true);
CREATE FUNCTION kits_live_consent_candidate.valid_windows(w jsonb,lo integer,hi integer) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(w) IS DISTINCT FROM 'array' OR jsonb_array_length(w) NOT BETWEEN 1 AND 42 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(w) e(v) WHERE jsonb_typeof(v) IS DISTINCT FROM 'object' OR v-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb OR NOT(v ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) OR EXISTS(SELECT 1 FROM jsonb_each(v) p WHERE jsonb_typeof(p.value) IS DISTINCT FROM 'number' OR (p.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(w) e(v) WHERE (v->>'day')::int NOT BETWEEN 0 AND 6 OR (v->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (v->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (v->>'startMinute')::int >= (v->>'endMinute')::int OR (v->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (v->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (v->>'maxBid')::int NOT BETWEEN lo AND hi OR (v->>'maxBid')::int%10<>0) THEN RETURN false; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(w) WITH ORDINALITY a(v,i) CROSS JOIN jsonb_array_elements(w) WITH ORDINALITY b(v,i) WHERE a.i<b.i AND a.v->>'day'=b.v->>'day' AND (a.v->>'startMinute')::int<(b.v->>'endMinute')::int AND (b.v->>'startMinute')::int<(a.v->>'endMinute')::int);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.valid_windows(jsonb,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
-- This is a separate live rule. No public setter or provisioner is provided.
CREATE TABLE kits_live_consent_candidate.rule(
 id uuid PRIMARY KEY,owner_id uuid NOT NULL,connection_id uuid NOT NULL,connection_revision bigint NOT NULL CHECK(connection_revision>=0),
 account text NOT NULL CHECK(account ~ '^[1-9][0-9]{0,15}$'),
 campaign text NOT NULL CHECK(campaign ~ '^cmp-[A-Za-z0-9-]{1,96}$'),
 ad_group text NOT NULL CHECK(ad_group ~ '^grp-[A-Za-z0-9-]{1,96}$'),
 product text NOT NULL CHECK(product ~ '^nad-[A-Za-z0-9-]{1,96}$'),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),min_bid integer NOT NULL CHECK(min_bid BETWEEN 50 AND 100000 AND min_bid%10=0),
 max_bid integer NOT NULL CHECK(max_bid BETWEEN 50 AND 100000 AND max_bid%10=0 AND max_bid>=min_bid),
 max_change integer NOT NULL CHECK(max_change BETWEEN 10 AND 100000 AND max_change%10=0),
 windows jsonb NOT NULL CHECK(kits_live_consent_candidate.valid_windows(windows,min_bid,max_bid)),
 active boolean NOT NULL DEFAULT false
);
CREATE TABLE kits_live_consent_candidate.consent(scope_id uuid PRIMARY KEY,owner_id uuid NOT NULL,connection_id uuid NOT NULL,connection_revision bigint NOT NULL,rule_revision bigint NOT NULL,terms jsonb NOT NULL,policy_version text NOT NULL,policy_hash text NOT NULL,active boolean NOT NULL DEFAULT false,generation bigint NOT NULL DEFAULT 1,changed_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION kits_live_consent_candidate.require_rule_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF ROW(NEW.owner_id,NEW.connection_id,NEW.connection_revision,NEW.account,NEW.campaign,NEW.ad_group,NEW.product,NEW.min_bid,NEW.max_bid,NEW.max_change,NEW.windows,NEW.active) IS DISTINCT FROM ROW(OLD.owner_id,OLD.connection_id,OLD.connection_revision,OLD.account,OLD.campaign,OLD.ad_group,OLD.product,OLD.min_bid,OLD.max_bid,OLD.max_change,OLD.windows,OLD.active) THEN
  IF NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'revision_required'; END IF;
 ELSIF NEW.revision<>OLD.revision THEN RAISE EXCEPTION 'unnecessary_revision'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.require_rule_revision() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER live_rule_revision BEFORE UPDATE ON kits_live_consent_candidate.rule FOR EACH ROW EXECUTE FUNCTION kits_live_consent_candidate.require_rule_revision();
CREATE TABLE kits_live_consent_candidate.event(operation_id uuid PRIMARY KEY,scope_id uuid NOT NULL,owner_id uuid NOT NULL,session_id uuid NOT NULL,action text NOT NULL CHECK(action IN ('accept','revoke')),terms jsonb,policy_version text NOT NULL,policy_hash text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE kits_live_consent_candidate.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_live_consent_candidate FROM PUBLIC,anon,authenticated,service_role;
-- Trusted server verifies JWT; database independently locks/rechecks session.
CREATE FUNCTION kits_live_consent_candidate.auth_member(p_user uuid,p_session uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_user IS NULL OR p_session IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_user) THEN RETURN false; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_user AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_user AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE NOWAIT;
 RETURN FOUND;
EXCEPTION WHEN lock_not_available THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.auth_member(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kits_live_consent_candidate.canonical(p_user uuid,p_scope uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r kits_live_consent_candidate.rule%rowtype; c kitsnode_ads_private.connections%rowtype;
BEGIN
 -- Connection is locked before rule, matching existing member lifecycle.
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_live_consent_candidate.rule WHERE id=p_scope AND owner_id=p_user) AND user_id=p_user FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO r FROM kits_live_consent_candidate.rule WHERE id=p_scope AND owner_id=p_user FOR UPDATE NOWAIT;
 IF NOT FOUND OR NOT r.active OR c.id<>r.connection_id OR c.status<>'read_connected' OR c.revision<>r.connection_revision OR c.customer_id IS DISTINCT FROM r.account THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('scopeId',r.id,'revision',r.revision,'account',r.account,'campaign',r.campaign,'group',r.ad_group,'product',r.product,'minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'windows',r.windows);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.canonical(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.kits_autobid_live_consent_view_candidate(p_user uuid,p_session uuid,p_scope uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t jsonb;
BEGIN
 IF NOT kits_live_consent_candidate.auth_member(p_user,p_session) THEN RETURN NULL; END IF;
 IF NOT coalesce((SELECT enabled FROM kits_live_consent_candidate.control WHERE id FOR SHARE),false) THEN RETURN NULL; END IF;
 t:=kits_live_consent_candidate.canonical(p_user,p_scope); IF t IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','terms',t);
END $$;
CREATE FUNCTION public.kits_autobid_live_consent_change_candidate(p_user uuid,p_session uuid,p_scope uuid,p_action text,p_operation uuid,p_terms jsonb,p_version text,p_hash text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r kits_live_consent_candidate.rule%rowtype; c kitsnode_ads_private.connections%rowtype; t jsonb; prev kits_live_consent_candidate.event%rowtype;
BEGIN
 IF p_scope IS NULL OR p_operation IS NULL OR p_action IS NULL OR p_action NOT IN ('accept','revoke') OR p_version IS DISTINCT FROM 'autobid-live-draft-v2' OR p_hash IS DISTINCT FROM 'f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c' OR (p_action='revoke' AND p_terms IS NOT NULL) OR (p_action='accept' AND jsonb_typeof(p_terms) IS DISTINCT FROM 'object') THEN RETURN NULL; END IF;
 IF NOT kits_live_consent_candidate.auth_member(p_user,p_session) THEN RETURN NULL; END IF;
 -- Lock ownership even for revocation when disconnected or feature gate is OFF.
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_live_consent_candidate.rule WHERE id=p_scope AND owner_id=p_user) AND user_id=p_user FOR UPDATE NOWAIT; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO r FROM kits_live_consent_candidate.rule WHERE id=p_scope AND owner_id=p_user FOR UPDATE NOWAIT; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 SELECT * INTO prev FROM kits_live_consent_candidate.event WHERE operation_id=p_operation;
 IF FOUND THEN
  IF prev.scope_id<>p_scope OR prev.owner_id<>p_user OR prev.session_id<>p_session OR prev.action<>p_action OR prev.terms IS DISTINCT FROM p_terms OR prev.policy_version<>p_version OR prev.policy_hash<>p_hash THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','replayed',true);
 END IF;
 IF p_action='accept' THEN
  IF NOT coalesce((SELECT enabled FROM kits_live_consent_candidate.control WHERE id FOR SHARE),false) THEN RETURN NULL; END IF;
  t:=kits_live_consent_candidate.canonical(p_user,p_scope);
  IF t IS NULL OR t IS DISTINCT FROM p_terms THEN RETURN NULL; END IF;
 END IF;
 INSERT INTO kits_live_consent_candidate.consent(scope_id,owner_id,connection_id,connection_revision,rule_revision,terms,policy_version,policy_hash,active) VALUES(r.id,r.owner_id,r.connection_id,r.connection_revision,r.revision,coalesce(t,'{}'::jsonb),p_version,p_hash,p_action='accept') ON CONFLICT(scope_id) DO UPDATE SET owner_id=excluded.owner_id,connection_id=excluded.connection_id,connection_revision=excluded.connection_revision,rule_revision=excluded.rule_revision,terms=excluded.terms,policy_version=excluded.policy_version,policy_hash=excluded.policy_hash,active=excluded.active,generation=kits_live_consent_candidate.consent.generation+1,changed_at=clock_timestamp();
 INSERT INTO kits_live_consent_candidate.event(operation_id,scope_id,owner_id,session_id,action,terms,policy_version,policy_hash) VALUES(p_operation,p_scope,p_user,p_session,p_action,p_terms,p_version,p_hash);
 RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','replayed',false);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_live_consent_view_candidate(uuid,uuid,uuid),public.kits_autobid_live_consent_change_candidate(uuid,uuid,uuid,text,uuid,jsonb,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_autobid_live_consent_view_candidate(uuid,uuid,uuid),public.kits_autobid_live_consent_change_candidate(uuid,uuid,uuid,text,uuid,jsonb,text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.kits_autobid_live_consent_list_candidate(p_user uuid,p_session uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE row record; t jsonb; scopes jsonb:='[]'::jsonb; is_enabled boolean;
BEGIN
 IF NOT kits_live_consent_candidate.auth_member(p_user,p_session) THEN RETURN NULL; END IF;
 SELECT enabled INTO is_enabled FROM kits_live_consent_candidate.control WHERE id FOR SHARE;
 IF is_enabled IS NULL THEN RETURN NULL; END IF;
 -- Active consents stay discoverable for revocation even if rules are disabled,
 -- disconnected, changed or the collection gate is off. Stored terms are only
 -- displayed to their locked authenticated owner.
 IF (SELECT count(*) FROM kits_live_consent_candidate.consent WHERE owner_id=p_user AND active)>100 THEN RETURN NULL; END IF;
 FOR row IN SELECT scope_id,terms FROM kits_live_consent_candidate.consent WHERE owner_id=p_user AND active ORDER BY scope_id LOOP
  t:=row.terms;
  IF t->>'scopeId' IS DISTINCT FROM row.scope_id::text OR NOT (t ?& ARRAY['account','campaign','group','product']) THEN RETURN NULL; END IF;
  scopes:=scopes||jsonb_build_array(jsonb_build_object('scopeId',t->'scopeId','account',t->'account','campaign',t->'campaign','group',t->'group','product',t->'product'));
 END LOOP;
 IF is_enabled THEN
  IF (SELECT count(*) FROM kits_live_consent_candidate.rule r WHERE r.owner_id=p_user AND r.active AND NOT EXISTS(SELECT 1 FROM kits_live_consent_candidate.consent c WHERE c.scope_id=r.id AND c.owner_id=p_user AND c.active))+jsonb_array_length(scopes)>100 THEN RETURN NULL; END IF;
  FOR row IN SELECT r.id FROM kits_live_consent_candidate.rule r WHERE r.owner_id=p_user AND r.active AND NOT EXISTS(SELECT 1 FROM kits_live_consent_candidate.consent c WHERE c.scope_id=r.id AND c.owner_id=p_user AND c.active) ORDER BY r.id LOOP
   t:=kits_live_consent_candidate.canonical(p_user,row.id);
   IF t IS NULL THEN CONTINUE; END IF;
   scopes:=scopes||jsonb_build_array(jsonb_build_object('scopeId',t->'scopeId','account',t->'account','campaign',t->'campaign','group',t->'group','product',t->'product'));
  END LOOP;
 END IF;
 RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','scopes',scopes);
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_live_consent_list_candidate(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_autobid_live_consent_list_candidate(uuid,uuid) TO service_role;
-- Eligibility test only. It does not grant or perform an external bid write.
CREATE FUNCTION public.kits_autobid_live_consent_guard_candidate(p_scope uuid,p_revision bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE owner uuid; t jsonb; active_terms jsonb; d_revision bigint; is_active boolean; d_version text; d_hash text;
BEGIN
 SELECT owner_id INTO owner FROM kits_live_consent_candidate.rule WHERE id=p_scope;
 IF owner IS NULL OR p_revision IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(owner::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=owner) THEN RETURN false; END IF;
 PERFORM 1 FROM auth.users WHERE id=owner AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE NOWAIT; IF NOT FOUND THEN RETURN false; END IF;
 IF NOT coalesce((SELECT enabled FROM kits_live_consent_candidate.control WHERE id FOR SHARE),false) THEN RETURN false; END IF;
 t:=kits_live_consent_candidate.canonical(owner,p_scope); IF t IS NULL THEN RETURN false; END IF;
 SELECT active,rule_revision,terms,policy_version,policy_hash INTO is_active,d_revision,active_terms,d_version,d_hash FROM kits_live_consent_candidate.consent WHERE scope_id=p_scope AND owner_id=owner FOR SHARE;
 RETURN coalesce(is_active AND d_revision=p_revision AND t=active_terms AND (t->>'revision')::bigint=p_revision AND d_version='autobid-live-draft-v2' AND d_hash='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c',false);
EXCEPTION WHEN lock_not_available OR invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_live_consent_guard_candidate(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_autobid_live_consent_guard_candidate(uuid,bigint) TO service_role;
