-- Synthetic only: no real Auth, permissions or customer data.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE ROLE req_test_anon NOLOGIN; CREATE ROLE req_test_service NOLOGIN;
CREATE SCHEMA request_rest_fixture;
CREATE TABLE request_rest_fixture.actor(id uuid PRIMARY KEY, active boolean NOT NULL, is_operator boolean NOT NULL);
CREATE TABLE request_rest_fixture.session(id uuid PRIMARY KEY, actor_id uuid NOT NULL REFERENCES request_rest_fixture.actor(id), active boolean NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE request_rest_fixture.scope(id uuid PRIMARY KEY, connected boolean NOT NULL, delegated boolean NOT NULL, revision bigint NOT NULL DEFAULT 0 CHECK(revision BETWEEN 0 AND 9007199254740991), preferences jsonb, generation uuid NOT NULL DEFAULT gen_random_uuid());
CREATE TABLE request_rest_fixture.operation(id uuid PRIMARY KEY,actor uuid NOT NULL,session uuid NOT NULL,scope uuid NOT NULL,expected bigint NOT NULL,preferences jsonb NOT NULL,result bigint NOT NULL);
REVOKE ALL ON SCHEMA request_rest_fixture FROM PUBLIC,req_test_anon,req_test_service;
-- Fixed RPC names represent a proposed contract only; none are deployed.
CREATE FUNCTION public.kits_invite_active_session(p_user uuid,p_session uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM request_rest_fixture.session WHERE id=p_session AND actor_id=p_user AND active AND expires_at>clock_timestamp())
$$;
CREATE FUNCTION request_rest_fixture.authorized(p_actor uuid,p_session uuid,p_operators uuid[]) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF p_operators IS NULL OR NOT(p_actor=ANY(p_operators)) THEN RETURN false; END IF;
 PERFORM 1 FROM request_rest_fixture.actor WHERE id=p_actor AND active AND is_operator FOR SHARE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM request_rest_fixture.session WHERE id=p_session AND actor_id=p_actor AND active AND expires_at>clock_timestamp() FOR SHARE; IF NOT FOUND THEN RETURN false; END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.kits_advertiser_request_read_generation_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s request_rest_fixture.scope%rowtype;
BEGIN
 IF NOT request_rest_fixture.authorized(p_actor,p_session,p_operators) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO s FROM request_rest_fixture.scope WHERE id=p_scope AND connected AND delegated FOR SHARE;IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
 IF NOT request_rest_fixture.authorized(p_actor,p_session,p_operators) THEN RETURN jsonb_build_object('ok',false); END IF;
 RETURN jsonb_build_object('ok',true,'revision',s.revision,'preferences',s.preferences,'generation',s.generation);
END $$;
CREATE FUNCTION public.kits_advertiser_request_save_generation_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid,p_generation uuid,p_operation uuid,p_revision bigint,p_preferences jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s request_rest_fixture.scope%rowtype; op request_rest_fixture.operation%rowtype;
BEGIN
 IF p_operation IS NULL OR p_revision IS NULL OR p_revision<0 OR p_revision>=9007199254740991 OR NOT coalesce(isolated_request_review.valid_preferences(p_preferences),false) THEN RETURN jsonb_build_object('ok',false); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 IF NOT request_rest_fixture.authorized(p_actor,p_session,p_operators) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO s FROM request_rest_fixture.scope WHERE id=p_scope AND connected AND delegated FOR UPDATE; IF NOT FOUND OR s.generation IS DISTINCT FROM p_generation THEN RETURN jsonb_build_object('ok',false); END IF;
 IF NOT request_rest_fixture.authorized(p_actor,p_session,p_operators) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO op FROM request_rest_fixture.operation WHERE id=p_operation;
 IF FOUND THEN
  IF op.actor<>p_actor OR op.session<>p_session OR op.scope<>p_scope OR op.expected<>p_revision OR op.preferences<>p_preferences THEN RETURN jsonb_build_object('ok',false); END IF;
  RETURN jsonb_build_object('ok',true,'revision',op.result,'replayed',true);
 END IF;
 IF s.revision<>p_revision THEN RETURN jsonb_build_object('ok',false,'reason','version_conflict'); END IF;
 UPDATE request_rest_fixture.scope SET revision=revision+1,preferences=p_preferences WHERE id=p_scope RETURNING * INTO s;
 INSERT INTO request_rest_fixture.operation VALUES(p_operation,p_actor,p_session,p_scope,p_revision,p_preferences,s.revision);
 RETURN jsonb_build_object('ok',true,'revision',s.revision,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.kits_invite_active_session(uuid,uuid) FROM PUBLIC,req_test_anon,req_test_service;
REVOKE ALL ON FUNCTION public.kits_advertiser_request_read_generation_candidate(uuid,uuid,uuid[],uuid) FROM PUBLIC,req_test_anon,req_test_service;
REVOKE ALL ON FUNCTION public.kits_advertiser_request_save_generation_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC,req_test_anon,req_test_service;
GRANT USAGE ON SCHEMA public TO req_test_anon,req_test_service;
GRANT EXECUTE ON FUNCTION public.kits_invite_active_session(uuid,uuid),public.kits_advertiser_request_read_generation_candidate(uuid,uuid,uuid[],uuid),public.kits_advertiser_request_save_generation_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,bigint,jsonb) TO req_test_service;
