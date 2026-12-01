-- Isolated-only draft, never a migration. No provider writer and no execution grant.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA autobid_live_draft_review;
REVOKE ALL ON SCHEMA autobid_live_draft_review FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE autobid_live_draft_review.gate(id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false);
INSERT INTO autobid_live_draft_review.gate(id) VALUES(true);
-- Synthetic canonical terms; a real rule service must own writes/versioning.
CREATE TABLE autobid_live_draft_review.terms(scope_id uuid PRIMARY KEY, rule_revision bigint NOT NULL, min_bid integer NOT NULL CHECK(min_bid>=50 AND min_bid%10=0), max_change integer NOT NULL CHECK(max_change>=10 AND max_change%10=0));
CREATE TABLE autobid_live_draft_review.state(
 scope_id uuid PRIMARY KEY, owner_id uuid NOT NULL, connection_id uuid NOT NULL, connection_revision bigint NOT NULL,
 campaign_id text NOT NULL, group_id text NOT NULL, product_id text NOT NULL, rule_revision bigint NOT NULL,
 terms jsonb NOT NULL, policy_version text NOT NULL, policy_hash text NOT NULL, active boolean NOT NULL, generation bigint NOT NULL CHECK(generation>0), changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE autobid_live_draft_review.event(
 operation_id uuid PRIMARY KEY, scope_id uuid NOT NULL, owner_id uuid NOT NULL, session_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('accept','revoke')), requested_revision bigint,
 terms jsonb, policy_version text NOT NULL, policy_hash text NOT NULL, generation bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE autobid_live_draft_review.terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE autobid_live_draft_review.gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE autobid_live_draft_review.state ENABLE ROW LEVEL SECURITY;
ALTER TABLE autobid_live_draft_review.event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA autobid_live_draft_review FROM PUBLIC,anon,authenticated,service_role;
-- Session and ownership must be verified by the server and rechecked here.
-- Receipt of this draft never permits a provider request or starts a rule.
CREATE FUNCTION public.autobid_live_consent_review(p_user uuid,p_session uuid,p_scope uuid,p_action text,p_operation uuid,p_revision bigint,p_terms jsonb,p_version text,p_hash text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s kits_autobid_schedule_private.scope%rowtype; c kitsnode_ads_private.connections%rowtype; e autobid_live_draft_review.event%rowtype; v_enabled boolean; g bigint; t autobid_live_draft_review.terms%rowtype; canonical jsonb;
BEGIN
 IF p_user IS NULL OR p_session IS NULL OR p_scope IS NULL OR p_operation IS NULL OR p_action IS NULL OR p_action NOT IN ('accept','revoke') OR (p_action='accept' AND (p_revision IS NULL OR p_revision<0)) OR (p_action='revoke' AND (p_revision IS NOT NULL OR p_terms IS NOT NULL)) OR (p_action='accept' AND jsonb_typeof(p_terms) IS DISTINCT FROM 'object') OR p_version IS DISTINCT FROM 'autobid-live-draft-v2' OR p_hash IS DISTINCT FROM 'f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c' THEN RETURN NULL; END IF;
 SELECT enabled INTO v_enabled FROM autobid_live_draft_review.gate WHERE id FOR SHARE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_user) THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_user AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_user AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=p_user) AND user_id=p_user FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=p_user FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 SELECT * INTO e FROM autobid_live_draft_review.event WHERE operation_id=p_operation;
 IF FOUND THEN
  IF e.owner_id<>p_user OR e.scope_id<>p_scope OR e.session_id<>p_session OR e.action<>p_action OR e.requested_revision IS DISTINCT FROM p_revision OR e.terms IS DISTINCT FROM p_terms OR e.policy_version<>p_version OR e.policy_hash<>p_hash THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','replayed',true);
 END IF;
 IF p_action='accept' AND (NOT v_enabled OR p_revision<>s.revision OR NOT s.active OR jsonb_typeof(s.windows) IS DISTINCT FROM 'array' OR jsonb_array_length(s.windows)=0 OR c.status<>'read_connected' OR c.customer_id IS DISTINCT FROM s.customer_id OR c.revision IS DISTINCT FROM s.connection_revision) THEN RETURN NULL; END IF;
 IF p_action='accept' THEN
  SELECT * INTO t FROM autobid_live_draft_review.terms WHERE scope_id=p_scope AND rule_revision=s.revision FOR SHARE;
  IF NOT FOUND OR t.min_bid>s.max_bid THEN RETURN NULL; END IF;
  canonical:=jsonb_build_object('scopeId',s.id,'revision',s.revision,'account',c.customer_id,'campaign',s.campaign_id,'group',s.group_id,'product',s.product_id,'minBid',t.min_bid,'maxBid',s.max_bid,'maxChange',t.max_change,'windows',s.windows);
  IF p_terms IS DISTINCT FROM canonical THEN RETURN NULL; END IF;
 END IF;
 -- Revocation must remain available even if the acceptance gate is OFF or
 -- connection status has changed. Repeated new operations remain auditable.
 SELECT generation INTO g FROM autobid_live_draft_review.state WHERE scope_id=p_scope FOR UPDATE;
 g:=coalesce(g,0)+1;
 INSERT INTO autobid_live_draft_review.state(scope_id,owner_id,connection_id,connection_revision,campaign_id,group_id,product_id,rule_revision,terms,policy_version,policy_hash,active,generation)
 VALUES(s.id,s.owner_id,s.connection_id,s.connection_revision,s.campaign_id,s.group_id,s.product_id,s.revision,coalesce(canonical,'{}'::jsonb),p_version,p_hash,p_action='accept',g)
 ON CONFLICT(scope_id) DO UPDATE SET owner_id=excluded.owner_id,connection_id=excluded.connection_id,connection_revision=excluded.connection_revision,campaign_id=excluded.campaign_id,group_id=excluded.group_id,product_id=excluded.product_id,rule_revision=excluded.rule_revision,terms=excluded.terms,policy_version=excluded.policy_version,policy_hash=excluded.policy_hash,active=excluded.active,generation=excluded.generation,changed_at=clock_timestamp();
 INSERT INTO autobid_live_draft_review.event(operation_id,scope_id,owner_id,session_id,action,requested_revision,terms,policy_version,policy_hash,generation) VALUES(p_operation,p_scope,p_user,p_session,p_action,p_revision,p_terms,p_version,p_hash,g);
 RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.autobid_live_consent_review(uuid,uuid,uuid,text,uuid,bigint,jsonb,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autobid_live_consent_review(uuid,uuid,uuid,text,uuid,bigint,jsonb,text,text) TO service_role;
-- Eligibility demonstration only; not a write capability. Any future sender
-- must repeat equivalent checks in its own intent transaction.
CREATE FUNCTION public.autobid_live_consent_guard_review(p_scope uuid,p_revision bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s kits_autobid_schedule_private.scope%rowtype; c kitsnode_ads_private.connections%rowtype; d autobid_live_draft_review.state%rowtype; owner uuid; enabled boolean; t autobid_live_draft_review.terms%rowtype; canonical jsonb;
BEGIN
 SELECT gate.enabled INTO enabled FROM autobid_live_draft_review.gate gate WHERE id FOR SHARE; IF enabled IS DISTINCT FROM true THEN RETURN false; END IF;
 SELECT owner_id INTO owner FROM kits_autobid_schedule_private.scope WHERE id=p_scope; IF owner IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(owner::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=owner) THEN RETURN false; END IF;
 PERFORM 1 FROM auth.users WHERE id=owner AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=owner) AND user_id=owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO t FROM autobid_live_draft_review.terms WHERE scope_id=p_scope AND rule_revision=s.revision FOR SHARE; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO d FROM autobid_live_draft_review.state WHERE scope_id=p_scope FOR SHARE; IF NOT FOUND THEN RETURN false; END IF;
 canonical:=jsonb_build_object('scopeId',s.id,'revision',s.revision,'account',c.customer_id,'campaign',s.campaign_id,'group',s.group_id,'product',s.product_id,'minBid',t.min_bid,'maxBid',s.max_bid,'maxChange',t.max_change,'windows',s.windows);
 RETURN d.terms=canonical AND d.active AND s.active AND s.revision=p_revision AND d.rule_revision=p_revision AND d.owner_id=s.owner_id AND d.connection_id=s.connection_id AND d.connection_revision=s.connection_revision AND d.campaign_id=s.campaign_id AND d.group_id=s.group_id AND d.product_id=s.product_id AND d.policy_version='autobid-live-draft-v2' AND d.policy_hash='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c' AND c.status='read_connected' AND c.customer_id IS NOT DISTINCT FROM s.customer_id AND c.revision=s.connection_revision;
END $$;
REVOKE ALL ON FUNCTION public.autobid_live_consent_guard_review(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autobid_live_consent_guard_review(uuid,bigint) TO service_role;
