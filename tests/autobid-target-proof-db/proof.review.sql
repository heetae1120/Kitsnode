-- ISOLATED FIXTURE ONLY. No production grants and no actual provider.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA kits_target_review;
CREATE TABLE kits_target_review.gate(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false);
INSERT INTO kits_target_review.gate(id) VALUES(true);
-- Candidate assignment model only: real assignment source has not been selected.
CREATE TABLE kits_target_review.assignment(actor_id uuid NOT NULL,connection_id uuid NOT NULL,active boolean NOT NULL DEFAULT false,PRIMARY KEY(actor_id,connection_id));
CREATE TABLE kits_target_review.ticket(id uuid PRIMARY KEY,actor_id uuid NOT NULL,session_id uuid NOT NULL,owner_id uuid NOT NULL,connection_id uuid NOT NULL,revision bigint NOT NULL,account text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),used boolean NOT NULL DEFAULT false);
ALTER TABLE kits_target_review.gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_target_review.assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_target_review.ticket ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA kits_target_review FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_target_review FROM PUBLIC,anon,authenticated,service_role;
-- All callers must be private server functions; p_actor/session/operators derive
-- from verified server identity and server configuration, never HTTP fields.
CREATE FUNCTION kits_target_review.binding(p_actor uuid,p_session uuid,p_ops uuid[],p_connection uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c kitsnode_ads_private.connections%rowtype; person uuid; initial_owner uuid;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_ops IS NULL OR p_connection IS NULL THEN RETURN NULL;END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_ops);
 PERFORM 1 FROM kits_target_review.gate WHERE id AND enabled FOR SHARE;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=p_connection;
 IF NOT FOUND OR c.user_id IS NULL THEN RETURN NULL;END IF; initial_owner:=c.user_id;
 FOR person IN SELECT DISTINCT x FROM unnest(ARRAY[p_actor,c.user_id]) x ORDER BY x LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(person::text,0));
  IF EXISTS(SELECT FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=person) THEN RETURN NULL;END IF;
 END LOOP;
 PERFORM 1 FROM auth.users WHERE id IN(p_actor,c.user_id) ORDER BY id FOR UPDATE NOWAIT;
 IF (SELECT count(*) FROM auth.users WHERE id IN(p_actor,c.user_id) AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()))<>(CASE WHEN p_actor=c.user_id THEN 1 ELSE 2 END) THEN RETURN NULL;END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE NOWAIT;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=p_connection FOR UPDATE NOWAIT;
 IF NOT FOUND OR c.user_id IS DISTINCT FROM initial_owner OR c.status<>'read_connected' OR c.customer_id IS NULL OR c.customer_id !~ '^[1-9][0-9]{0,15}$' THEN RETURN NULL;END IF;
 PERFORM 1 FROM kits_target_review.assignment WHERE actor_id=p_actor AND connection_id=p_connection AND active FOR SHARE NOWAIT;IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('ownerId',c.user_id,'connectionId',c.id,'customerId',c.customer_id,'revision',c.revision);
EXCEPTION WHEN lock_not_available OR insufficient_privilege THEN RETURN NULL;
END $$;
CREATE FUNCTION kits_target_review.begin(p_actor uuid,p_session uuid,p_ops uuid[],p_connection uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE b jsonb;t uuid:=gen_random_uuid();
BEGIN
 b:=kits_target_review.binding(p_actor,p_session,p_ops,p_connection);IF b IS NULL THEN RETURN NULL;END IF;
 INSERT INTO kits_target_review.ticket(id,actor_id,session_id,owner_id,connection_id,revision,account) VALUES(t,p_actor,p_session,(b->>'ownerId')::uuid,p_connection,(b->>'revision')::bigint,b->>'customerId');
 RETURN b||jsonb_build_object('ticketId',t);
END $$;
CREATE FUNCTION kits_target_review.issue(p_actor uuid,p_session uuid,p_ops uuid[],p_ticket uuid,p_owner uuid,p_connection uuid,p_account text,p_revision bigint,p_campaign text,p_group text,p_product text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE b jsonb;t kits_target_review.ticket%rowtype; aid uuid:=gen_random_uuid(); n timestamptz;
BEGIN
 IF p_campaign !~ '^cmp-[A-Za-z0-9-]{1,96}$' OR p_group !~ '^grp-[A-Za-z0-9-]{1,96}$' OR p_product !~ '^nad-[A-Za-z0-9-]{1,96}$' OR p_campaign IS NULL OR p_group IS NULL OR p_product IS NULL THEN RETURN NULL;END IF;
 b:=kits_target_review.binding(p_actor,p_session,p_ops,p_connection);IF b IS NULL OR (b->>'ownerId')::uuid IS DISTINCT FROM p_owner OR b->>'customerId' IS DISTINCT FROM p_account OR (b->>'revision')::bigint IS DISTINCT FROM p_revision THEN RETURN NULL;END IF;
 SELECT * INTO t FROM kits_target_review.ticket WHERE id=p_ticket FOR UPDATE NOWAIT;n:=clock_timestamp();
 IF NOT FOUND OR t.used OR t.actor_id IS DISTINCT FROM p_actor OR t.session_id IS DISTINCT FROM p_session OR t.owner_id IS DISTINCT FROM p_owner OR t.connection_id IS DISTINCT FROM p_connection OR t.account IS DISTINCT FROM p_account OR t.revision IS DISTINCT FROM p_revision OR n<t.created_at OR n>=t.created_at+interval '60 seconds' THEN RETURN NULL;END IF;
 INSERT INTO kits_live_consent_candidate.target_attestation VALUES(aid,p_actor,p_owner,p_connection,p_revision,p_account,p_campaign,p_group,p_product,t.created_at+interval '60 seconds',NULL);
 UPDATE kits_target_review.ticket SET used=true WHERE id=p_ticket;
 RETURN jsonb_build_object('ok',true,'id',aid);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
-- Assignment is rechecked under the same transaction as the single-use save.
CREATE FUNCTION kits_target_review.save(p_actor uuid,p_session uuid,p_ops uuid[],p_owner uuid,p_connection uuid,p_scope uuid,p_attestation uuid,p_operation uuid,p_revision bigint,p_settings jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE b jsonb;
BEGIN
 b:=kits_target_review.binding(p_actor,p_session,p_ops,p_connection);IF b IS NULL OR (b->>'ownerId')::uuid IS DISTINCT FROM p_owner THEN RETURN NULL;END IF;
 RETURN public.kits_autobid_live_rule_save_candidate(p_actor,p_session,p_ops,p_owner,p_connection,p_scope,p_attestation,p_operation,p_revision,p_settings);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kits_target_review FROM PUBLIC,anon,authenticated,service_role;
-- The old service role grant bypasses assignment checks: only the owner of this
-- isolated schema may call it, through the narrowly granted wrapper below.
REVOKE ALL ON FUNCTION public.kits_autobid_live_rule_save_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA kits_target_review TO service_role;
GRANT EXECUTE ON FUNCTION kits_target_review.save(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb) TO service_role;
