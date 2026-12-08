-- Private server-only, immutable human reviews and managed keyword provenance.
CREATE TABLE kitsnode_autobid_admin.cross_exclusion_plans (
 id uuid PRIMARY KEY,
 version bigint NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
 actor_id uuid NOT NULL, session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),
 prepare_operation_id uuid NOT NULL UNIQUE,
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 plan_hash text NOT NULL CHECK(plan_hash ~ '^[a-f0-9]{64}$'),
 plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object'),
 snapshots jsonb NOT NULL CHECK(jsonb_typeof(snapshots)='object'),
 bindings jsonb NOT NULL CHECK(jsonb_typeof(bindings)='object'),
 review jsonb NOT NULL CHECK(jsonb_typeof(review)='array'),
 cohort_proof jsonb NOT NULL CHECK(jsonb_typeof(cohort_proof)='object'),
 state text NOT NULL CHECK(state IN('prepared','confirmed','applied','unknown','blocked')),
 expires_at_ms bigint NOT NULL,
 confirm_operation_id uuid UNIQUE,
 confirmed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((state='prepared') OR confirmed_at IS NOT NULL OR state='blocked')
);
CREATE INDEX cross_exclusion_plan_scope ON kitsnode_autobid_admin.cross_exclusion_plans(connection_id,campaign_id,created_at DESC);
CREATE TABLE kitsnode_autobid_admin.cross_exclusion_ownership (
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 delegation_generation uuid NOT NULL,
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),
 group_id text NOT NULL CHECK(group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'),
 target_id text NOT NULL CHECK(target_id ~ '^tgt-[A-Za-z0-9-]{1,100}$'),
 revision bigint NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991),
 managed_rows jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(managed_rows)='array' AND jsonb_array_length(managed_rows)<=70),
 last_plan_id uuid REFERENCES kitsnode_autobid_admin.cross_exclusion_plans(id),
 last_operation_id uuid,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(connection_id,delegation_generation,campaign_id,group_id)
);
CREATE TABLE kitsnode_autobid_admin.cross_exclusion_intents (
 operation_id uuid PRIMARY KEY,
 actor_id uuid NOT NULL,session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),
 plan_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.cross_exclusion_plans(id),
 plan_version bigint NOT NULL,
 plan_hash text NOT NULL CHECK(plan_hash ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN('reserved','sending','applied','unknown','blocked')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX cross_exclusion_one_unresolved ON kitsnode_autobid_admin.cross_exclusion_intents(connection_id,campaign_id) WHERE state IN('reserved','sending','unknown');
CREATE TABLE kitsnode_autobid_admin.cross_exclusion_steps (
 operation_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.cross_exclusion_intents(operation_id),
 step_id text NOT NULL,
 step_index integer NOT NULL CHECK(step_index>=0),
 group_id text NOT NULL CHECK(group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'),
 target_id text NOT NULL CHECK(target_id ~ '^tgt-[A-Za-z0-9-]{1,100}$'),
 phase text NOT NULL CHECK(phase IN('add','remove')),
 expected_rows_hash text NOT NULL CHECK(expected_rows_hash ~ '^[a-f0-9]{64}$'),
 desired_rows_hash text NOT NULL CHECK(desired_rows_hash ~ '^[a-f0-9]{64}$'),
 desired_rows jsonb NOT NULL CHECK(jsonb_typeof(desired_rows)='array'),
 state text NOT NULL CHECK(state IN('reserved','sending','applied','unknown')),
 body_hash text CHECK(body_hash IS NULL OR body_hash ~ '^[a-f0-9]{64}$'),
 body jsonb,
 observed_fingerprint text,
 observed_rows jsonb,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(operation_id,step_id),UNIQUE(operation_id,step_index)
);
CREATE TABLE kitsnode_autobid_admin.cross_exclusion_start_attestations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL,session_id uuid NOT NULL,session_expires_ms bigint NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 campaign_id text NOT NULL,group_id text NOT NULL,product_id text NOT NULL,
 profile_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.advertising_profiles(id),
 profile_revision bigint NOT NULL,
 plan_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.cross_exclusion_plans(id),
 plan_version bigint NOT NULL,plan_hash text NOT NULL,
 binding jsonb NOT NULL,registry_version bigint NOT NULL,
 ownership_revision bigint NOT NULL,rows_hash text NOT NULL CHECK(rows_hash ~ '^[a-f0-9]{64}$'),
 settings jsonb NOT NULL,
 issued_at_ms bigint NOT NULL,expires_at_ms bigint NOT NULL,
 state text NOT NULL CHECK(state IN('issued','consumed','superseded')),
 consumed_at_ms bigint,
 CHECK(expires_at_ms>issued_at_ms AND expires_at_ms-issued_at_ms<=30000)
);
CREATE UNIQUE INDEX cross_exclusion_one_start_attestation ON kitsnode_autobid_admin.cross_exclusion_start_attestations(connection_id,group_id) WHERE state='issued';
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['cross_exclusion_plans','cross_exclusion_ownership','cross_exclusion_intents','cross_exclusion_steps','cross_exclusion_start_attestations'] LOOP
  EXECUTE format('ALTER TABLE kitsnode_autobid_admin.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON kitsnode_autobid_admin.%I FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server',t);
 END LOOP;
END $$;

-- Narrow helper reads selected private profiles and locks execution state using
-- the same registry/session/connection boundary as the existing profile RPC.
CREATE FUNCTION kitsnode_autobid_admin.cross_exclusion_group_state(p_actor uuid,p_session uuid,p_expires bigint,p_connection uuid,p_campaign text,p_group text,p_product text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE authorized jsonb;c kitsnode_autobid_admin.connections%rowtype;t kitsnode_autobid_admin.product_targets%rowtype;p kitsnode_autobid_admin.advertising_profiles%rowtype;busy boolean;
BEGIN
 authorized:=kitsnode_autobid_admin.advertising_profiles(p_actor,p_session,p_expires,jsonb_build_object('action','overview','connectionId',p_connection));
 IF authorized IS NULL OR authorized->>'ok' IS DISTINCT FROM 'true' THEN RETURN NULL;END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=p_connection;
 SELECT * INTO t FROM kitsnode_autobid_admin.product_targets WHERE connection_id=p_connection AND product_id=p_product AND campaign_id=p_campaign AND group_id=p_group AND active AND connection_generation=c.connection_generation AND delegation_generation=c.delegation_generation AND verified_until>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO p FROM kitsnode_autobid_admin.advertising_profiles WHERE connection_id=p_connection AND generation=c.delegation_generation AND campaign_id=p_campaign AND group_id=p_group AND product_id=p_product AND selected AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM r.id FROM kitsnode_autobid_execution.rules r WHERE r.connection_id=p_connection AND r.group_id=p_group ORDER BY r.id FOR UPDATE;
 busy:=EXISTS(SELECT FROM kitsnode_autobid_execution.rules r WHERE r.connection_id=p_connection AND r.group_id=p_group AND r.running) OR EXISTS(SELECT FROM kitsnode_autobid_execution.attempts a JOIN kitsnode_autobid_execution.rules r ON r.id=a.rule_id WHERE r.connection_id=p_connection AND r.group_id=p_group AND a.state IN('claimed','sending','consumed','paused','unconfirmed'));
 IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR t.verified_until<=clock_timestamp() THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('ok',true,'groupId',p.group_id,'productId',p.product_id,'profileId',p.id,'profileRevision',p.revision,'name',p.data->'name','representativeKeyword',p.data->'representativeKeyword','device',p.data->'device','searchSurface',p.data->'searchSurface','automationRunning',busy);
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.cross_exclusion_group_state(uuid,uuid,bigint,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.cross_exclusion_group_state(uuid,uuid,bigint,uuid,text,text,text) TO kitsnode_autobid_config_server;

-- Trigger-only fences also cover pre-existing execution/start entry points.
-- These are private internal trigger functions, not user-callable RPCs.
CREATE FUNCTION kitsnode_autobid_admin.guard_cross_exclusion_rule_start() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.running AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i JOIN kitsnode_autobid_admin.cross_exclusion_plans p ON p.id=i.plan_id WHERE i.connection_id=NEW.connection_id AND i.campaign_id=NEW.campaign_id AND i.state IN('reserved','sending','unknown') AND EXISTS(SELECT FROM jsonb_array_elements(p.plan->'groups') g WHERE g->>'groupId'=NEW.group_id)) THEN RAISE EXCEPTION 'cross_exclusion_in_progress';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.guard_cross_exclusion_rule_start() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TRIGGER cross_exclusion_rule_start BEFORE INSERT OR UPDATE OF running ON kitsnode_autobid_execution.rules FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.guard_cross_exclusion_rule_start();
CREATE FUNCTION kitsnode_autobid_admin.guard_cross_exclusion_profile_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.connection_id=OLD.connection_id AND i.campaign_id=OLD.campaign_id AND i.state IN('reserved','sending','unknown') AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_plans p,jsonb_array_elements(p.plan->'groups') g WHERE p.id=i.plan_id AND g->>'groupId'=OLD.group_id)) THEN RAISE EXCEPTION 'cross_exclusion_in_progress';END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.guard_cross_exclusion_profile_change() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TRIGGER cross_exclusion_profile_change BEFORE UPDATE OR DELETE ON kitsnode_autobid_admin.advertising_profiles FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.guard_cross_exclusion_profile_change();

-- Static command RPC: config/runtime receives no raw table privileges. The
-- command selects a fixed statement below; no caller SQL is ever executed.
CREATE FUNCTION kitsnode_autobid_admin.cross_exclusion_data(p_actor uuid,p_session uuid,p_expires bigint,p_connection uuid,p_mode text,p_action text,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record;subject record;blocks record;owner uuid;c kitsnode_autobid_admin.connections%rowtype;command text;result jsonb;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_connection IS NULL OR p_mode IS NULL OR p_action IS NULL OR p_mode NOT IN('read','write','stop') OR jsonb_typeof(p_args) IS DISTINCT FROM 'array' OR jsonb_array_length(p_args)>20 THEN RETURN NULL;END IF;
 IF p_mode='read' AND p_action NOT IN('applied_plan_latest','ownership_read','plan_read','phases_read','prepare_read','version_next','intent_read','operation_read','unresolved_read','step_read','previous_read','applied_count','states_read') THEN RETURN NULL;END IF;
 IF p_mode='stop' AND p_action NOT IN('ownership_read','plan_read','phases_read','intent_read','step_read','applied_count','states_read','ownership_update','step_applied','step_unknown','intent_finish','plan_finish') THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();IF registry.ready IS DISTINCT FROM true OR NOT(p_actor=ANY(registry.ids)) THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);IF subject.present IS DISTINCT FROM true OR (p_mode<>'stop' AND subject.healthy IS DISTINCT FROM true) OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
 SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(p_actor);IF p_mode<>'stop' AND (blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false) THEN RETURN NULL;END IF;
 SELECT owner_id INTO owner FROM kitsnode_autobid_admin.connections WHERE id=p_connection;IF NOT FOUND THEN RETURN NULL;END IF;
 IF owner IS NOT NULL AND owner<>p_actor THEN
  SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(owner);IF subject.present IS DISTINCT FROM true OR (p_mode<>'stop' AND subject.healthy IS DISTINCT FROM true) THEN RETURN NULL;END IF;
  SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(owner);IF p_mode<>'stop' AND (blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false) THEN RETURN NULL;END IF;
 END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.lock_connection(p_connection);IF NOT FOUND OR c.owner_id IS DISTINCT FROM owner THEN RETURN NULL;END IF;
 IF p_mode<>'stop' AND (NOT c.active OR NOT c.read_allowed OR p_mode='write' AND NOT c.write_allowed OR c.delegation_expires_at<=clock_timestamp()) THEN RETURN NULL;END IF;
 CASE p_action
 WHEN 'applied_plan_latest' THEN command:=$q$SELECT p.*,i.operation_id AS applied_operation_id,(SELECT coalesce(jsonb_object_agg(s.group_id,s.n),'{}'::jsonb) FROM (SELECT group_id,count(*)::integer AS n FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=i.operation_id AND state='applied' GROUP BY group_id) s) AS applied_counts FROM kitsnode_autobid_admin.cross_exclusion_plans p JOIN kitsnode_autobid_admin.cross_exclusion_intents i ON i.plan_id=p.id WHERE p.connection_id=$21::uuid AND p.campaign_id=$2 AND p.state='applied' AND i.state='applied' AND EXISTS(SELECT FROM jsonb_array_elements(p.plan->'groups') g WHERE g->>'groupId'=$3) ORDER BY p.version DESC,p.created_at DESC LIMIT 1 FOR UPDATE OF p,i$q$;
 WHEN 'ownership_read' THEN command:=$q$SELECT * FROM kitsnode_autobid_admin.cross_exclusion_ownership WHERE connection_id=$21::uuid AND delegation_generation=$2::uuid AND campaign_id=$3 AND group_id=$4 FOR UPDATE$q$;
 WHEN 'plan_read' THEN command:=$q$SELECT * FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE id=$1::uuid AND connection_id=$21::uuid AND campaign_id=$3 AND actor_id=$22::uuid AND session_id=$23::uuid FOR UPDATE$q$;
 WHEN 'phases_read' THEN command:=$q$SELECT phase FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1::uuid AND group_id=$2 AND state='applied' AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid) ORDER BY step_index$q$;
 WHEN 'prepare_read' THEN command:=$q$SELECT * FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE prepare_operation_id=$1::uuid AND connection_id=$21::uuid AND actor_id=$22::uuid AND session_id=$23::uuid FOR UPDATE$q$;
 WHEN 'ownership_insert' THEN command:=$q$INSERT INTO kitsnode_autobid_admin.cross_exclusion_ownership(connection_id,delegation_generation,campaign_id,group_id,target_id,revision,managed_rows) SELECT $21::uuid,$2::uuid,$3,$4,$5,0,'[]'::jsonb WHERE $2::uuid=(SELECT delegation_generation FROM kitsnode_autobid_admin.connections WHERE id=$21::uuid) RETURNING *$q$;
 WHEN 'version_next' THEN command:=$q$SELECT coalesce(max(version),0)+1 AS next FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE connection_id=$21::uuid AND campaign_id=$2$q$;
 WHEN 'plan_insert' THEN command:=$q$INSERT INTO kitsnode_autobid_admin.cross_exclusion_plans(id,version,actor_id,session_id,connection_id,campaign_id,prepare_operation_id,request_hash,plan_hash,plan,snapshots,bindings,review,cohort_proof,state,expires_at_ms) VALUES($1::uuid,$2::bigint,$22::uuid,$23::uuid,$21::uuid,$6,$7::uuid,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,'prepared',$15::bigint) RETURNING *$q$;
 WHEN 'plan_confirm' THEN command:=$q$UPDATE kitsnode_autobid_admin.cross_exclusion_plans SET state='confirmed',confirm_operation_id=$2::uuid,confirmed_at=clock_timestamp() WHERE id=$1::uuid AND connection_id=$21::uuid AND actor_id=$22::uuid AND session_id=$23::uuid AND state='prepared' RETURNING *$q$;
 WHEN 'intent_read' THEN command:=$q$SELECT * FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE operation_id=$1::uuid AND connection_id=$21::uuid AND actor_id=$22::uuid AND session_id=$23::uuid FOR UPDATE$q$;
 WHEN 'operation_read' THEN command:=$q$SELECT operation_id FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE operation_id=$1::uuid AND connection_id=$21::uuid$q$;
 WHEN 'unresolved_read' THEN command:=$q$SELECT operation_id FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE connection_id=$21::uuid AND campaign_id=$2 AND state IN('reserved','sending','unknown')$q$;
 WHEN 'intent_insert' THEN command:=$q$INSERT INTO kitsnode_autobid_admin.cross_exclusion_intents(operation_id,actor_id,session_id,connection_id,campaign_id,plan_id,plan_version,plan_hash,state) SELECT $1::uuid,$22::uuid,$23::uuid,$21::uuid,$5,$6::uuid,$7::bigint,$8,'reserved' WHERE EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_plans p WHERE p.id=$6::uuid AND p.connection_id=$21::uuid AND p.actor_id=$22::uuid AND p.session_id=$23::uuid AND p.state='confirmed' AND p.version=$7::bigint AND p.plan_hash=$8) RETURNING *$q$;
 WHEN 'step_insert' THEN command:=$q$INSERT INTO kitsnode_autobid_admin.cross_exclusion_steps(operation_id,step_id,step_index,group_id,target_id,phase,expected_rows_hash,desired_rows_hash,desired_rows,state) SELECT $1::uuid,$2,$3::integer,$4,$5,$6,$7,$8,$9::jsonb,'reserved' WHERE EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid AND i.state='reserved') RETURNING *$q$;
 WHEN 'step_read' THEN command:=$q$SELECT * FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1::uuid AND step_id=$2 AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid) FOR UPDATE$q$;
 WHEN 'previous_read' THEN command:=$q$SELECT step_id FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1::uuid AND step_index<$2::integer AND state<>'applied' AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid)$q$;
 WHEN 'step_consume' THEN command:=$q$UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='sending',body_hash=$3,body=$4::jsonb,updated_at=clock_timestamp() WHERE operation_id=$1::uuid AND step_id=$2 AND state='reserved' AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid AND i.state IN('reserved','sending')) RETURNING *$q$;
 WHEN 'intent_consume' THEN command:=$q$UPDATE kitsnode_autobid_admin.cross_exclusion_intents SET state='sending',updated_at=clock_timestamp() WHERE operation_id=$1::uuid AND connection_id=$21::uuid AND actor_id=$22::uuid AND session_id=$23::uuid AND state IN('reserved','sending') RETURNING *$q$;
 WHEN 'step_unknown' THEN command:=$q$UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='unknown',updated_at=clock_timestamp() WHERE operation_id=$1::uuid AND step_id=$2 AND state='sending' AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid) RETURNING *$q$;
 WHEN 'applied_count' THEN command:=$q$SELECT count(*)::integer AS n FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1::uuid AND group_id=$2 AND state='applied' AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid)$q$;
 WHEN 'ownership_update' THEN command:=$q$UPDATE kitsnode_autobid_admin.cross_exclusion_ownership SET managed_rows=$5::jsonb,revision=revision+1,last_plan_id=$6::uuid,last_operation_id=$7::uuid,updated_at=clock_timestamp() WHERE connection_id=$21::uuid AND delegation_generation=$2::uuid AND campaign_id=$3 AND group_id=$4 AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$7::uuid AND i.plan_id=$6::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid AND i.state='sending') RETURNING *$q$;
 WHEN 'step_applied' THEN command:=$q$UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='applied',observed_fingerprint=$3,observed_rows=$4::jsonb,updated_at=clock_timestamp() WHERE operation_id=$1::uuid AND step_id=$2 AND state='sending' AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid AND i.state='sending') RETURNING *$q$;
 WHEN 'states_read' THEN command:=$q$SELECT state FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1::uuid AND EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents i WHERE i.operation_id=$1::uuid AND i.connection_id=$21::uuid AND i.actor_id=$22::uuid AND i.session_id=$23::uuid)$q$;
 WHEN 'intent_finish' THEN command:=$q$UPDATE kitsnode_autobid_admin.cross_exclusion_intents SET state=$2,updated_at=clock_timestamp() WHERE operation_id=$1::uuid AND connection_id=$21::uuid AND actor_id=$22::uuid AND session_id=$23::uuid AND state IN('reserved','sending') RETURNING *$q$;
 WHEN 'plan_finish' THEN command:=$q$UPDATE kitsnode_autobid_admin.cross_exclusion_plans SET state=$2 WHERE id=$1::uuid AND connection_id=$21::uuid AND actor_id=$22::uuid AND session_id=$23::uuid AND state='confirmed' RETURNING *$q$;
 ELSE RETURN NULL;
 END CASE;
 EXECUTE 'WITH q AS ('||command||') SELECT jsonb_build_object(''rows'',coalesce(jsonb_agg(to_jsonb(q)),''[]''::jsonb)) FROM q' INTO result
 USING p_args->>0,p_args->>1,p_args->>2,p_args->>3,p_args->>4,p_args->>5,p_args->>6,p_args->>7,p_args->>8,p_args->>9,p_args->>10,p_args->>11,p_args->>12,p_args->>13,p_args->>14,p_args->>15,p_args->>16,p_args->>17,p_args->>18,p_args->>19,p_connection,p_actor,p_session;
 IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR p_mode<>'stop' AND c.delegation_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'cross_exclusion_authority_expired';END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.cross_exclusion_data(uuid,uuid,bigint,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.cross_exclusion_data(uuid,uuid,bigint,uuid,text,text,jsonb) TO kitsnode_autobid_config_server;

-- Records a short-lived trusted server observation after remote exclusion
-- verification. It grants no rule start; the trigger helper consumes it once.
CREATE FUNCTION kitsnode_autobid_admin.cross_exclusion_record_start(p_actor uuid,p_session uuid,p_expires bigint,p_connection uuid,p_group text,p_product text,p_profile uuid,p_revision bigint,p_plan uuid,p_plan_version bigint,p_plan_hash text,p_binding jsonb,p_owned_revision bigint,p_rows_hash text,p_settings jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE profile kitsnode_autobid_admin.advertising_profiles%rowtype;c kitsnode_autobid_admin.connections%rowtype;review kitsnode_autobid_admin.cross_exclusion_plans%rowtype;registry record;listed jsonb;g jsonb;ms bigint;new_id uuid;op uuid;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_connection IS NULL OR p_profile IS NULL OR p_plan IS NULL OR p_rows_hash IS NULL OR p_rows_hash!~'^[a-f0-9]{64}$' THEN RETURN NULL;END IF;
 SELECT * INTO profile FROM kitsnode_autobid_admin.advertising_profiles WHERE id=p_profile AND connection_id=p_connection AND group_id=p_group AND product_id=p_product;
 IF NOT FOUND THEN RETURN NULL;END IF;
 listed:=kitsnode_autobid_admin.advertising_profiles(p_actor,p_session,p_expires,jsonb_build_object('action','list','connectionId',p_connection,'campaignId',profile.campaign_id,'groupId',p_group,'productId',p_product));
 IF listed->>'ok' IS DISTINCT FROM 'true' THEN RETURN NULL;END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.lock_connection(p_connection);SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 SELECT * INTO profile FROM kitsnode_autobid_admin.advertising_profiles WHERE id=p_profile AND selected AND deleted_at IS NULL FOR UPDATE;
 IF NOT c.active OR NOT c.write_allowed OR profile.generation<>c.delegation_generation OR profile.revision<>p_revision OR profile.data->'settings' IS DISTINCT FROM p_settings OR p_binding->>'connectionGeneration' IS DISTINCT FROM c.connection_generation::text OR p_binding->>'delegationGeneration' IS DISTINCT FROM c.delegation_generation::text OR (p_binding->>'connectionRevision')::bigint IS DISTINCT FROM c.revision THEN RETURN NULL;END IF;
 SELECT * INTO review FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE id=p_plan AND connection_id=p_connection AND campaign_id=profile.campaign_id AND version=p_plan_version AND plan_hash=p_plan_hash AND state='applied';IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT value INTO g FROM jsonb_array_elements(review.plan->'groups') WHERE value->>'groupId'=p_group;
 IF g->>'profileId' IS DISTINCT FROM p_profile::text OR (g->>'profileRevision')::bigint IS DISTINCT FROM p_revision OR g->>'representativeKeyword' IS DISTINCT FROM profile.data->>'representativeKeyword' THEN RETURN NULL;END IF;
 IF NOT EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_ownership WHERE connection_id=p_connection AND delegation_generation=c.delegation_generation AND campaign_id=profile.campaign_id AND group_id=p_group AND revision=p_owned_revision AND target_id=g->>'expectedTargetId') OR EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE connection_id=p_connection AND campaign_id=profile.campaign_id AND state IN('reserved','sending','unknown')) THEN RETURN NULL;END IF;
 SELECT operation_id INTO op FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE plan_id=p_plan AND state='applied';IF NOT FOUND THEN RETURN NULL;END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000);IF p_expires<=ms THEN RETURN NULL;END IF;
 UPDATE kitsnode_autobid_admin.cross_exclusion_start_attestations SET state='superseded' WHERE connection_id=p_connection AND group_id=p_group AND state='issued';
 INSERT INTO kitsnode_autobid_admin.cross_exclusion_start_attestations(actor_id,session_id,session_expires_ms,connection_id,campaign_id,group_id,product_id,profile_id,profile_revision,plan_id,plan_version,plan_hash,binding,registry_version,ownership_revision,rows_hash,settings,issued_at_ms,expires_at_ms,state)
 VALUES(p_actor,p_session,p_expires,p_connection,profile.campaign_id,p_group,p_product,p_profile,p_revision,p_plan,p_plan_version,p_plan_hash,p_binding,registry.version,p_owned_revision,p_rows_hash,p_settings,ms,least(ms+30000,p_expires),'issued') RETURNING id INTO new_id;
 RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.cross_exclusion_record_start(uuid,uuid,bigint,uuid,text,text,uuid,bigint,uuid,bigint,text,jsonb,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.cross_exclusion_record_start(uuid,uuid,bigint,uuid,text,text,uuid,bigint,uuid,bigint,text,jsonb,bigint,text,jsonb) TO kitsnode_autobid_config_server;

-- Trigger-only start fence. Caller derives actor/session from the current rule
-- approval; another session cannot borrow an attestation. No direct RPC grant.
CREATE FUNCTION kitsnode_autobid_admin.cross_exclusion_profile_start_ready(p_actor uuid,p_session uuid,p_connection uuid,p_group text,p_product text,p_settings jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE a kitsnode_autobid_admin.cross_exclusion_start_attestations%rowtype;profile kitsnode_autobid_admin.advertising_profiles%rowtype;c kitsnode_autobid_admin.connections%rowtype;review kitsnode_autobid_admin.cross_exclusion_plans%rowtype;registry record;listed jsonb;peer jsonb;own kitsnode_autobid_admin.cross_exclusion_ownership%rowtype;expected_owned jsonb;operation uuid;applied bigint;ms bigint;changed integer;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_connection IS NULL OR p_group IS NULL OR p_product IS NULL OR jsonb_typeof(p_settings) IS DISTINCT FROM 'object' THEN RETURN false;END IF;
 SELECT * INTO a FROM kitsnode_autobid_admin.cross_exclusion_start_attestations WHERE actor_id=p_actor AND session_id=p_session AND connection_id=p_connection AND group_id=p_group AND product_id=p_product AND state='issued' ORDER BY issued_at_ms DESC LIMIT 1;
 IF NOT FOUND THEN RETURN false;END IF;
 listed:=kitsnode_autobid_admin.advertising_profiles(p_actor,p_session,a.session_expires_ms,jsonb_build_object('action','list','connectionId',p_connection,'campaignId',a.campaign_id,'groupId',p_group,'productId',p_product));IF listed->>'ok' IS DISTINCT FROM 'true' THEN RETURN false;END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.lock_connection(p_connection);SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 SELECT * INTO a FROM kitsnode_autobid_admin.cross_exclusion_start_attestations WHERE id=a.id AND state='issued' FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000);
 IF a.expires_at_ms<=ms OR a.session_expires_ms<=ms OR registry.version<>a.registry_version OR NOT c.active OR NOT c.write_allowed OR c.delegation_expires_at<=clock_timestamp() OR a.binding->>'connectionGeneration' IS DISTINCT FROM c.connection_generation::text OR a.binding->>'delegationGeneration' IS DISTINCT FROM c.delegation_generation::text OR (a.binding->>'connectionRevision')::bigint IS DISTINCT FROM c.revision THEN RETURN false;END IF;
 SELECT * INTO profile FROM kitsnode_autobid_admin.advertising_profiles WHERE id=a.profile_id AND connection_id=p_connection AND group_id=p_group AND product_id=p_product AND selected AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR profile.generation<>c.delegation_generation OR profile.revision<>a.profile_revision OR profile.data->'settings' IS DISTINCT FROM p_settings OR a.settings IS DISTINCT FROM p_settings THEN RETURN false;END IF;
 SELECT * INTO review FROM kitsnode_autobid_admin.cross_exclusion_plans p WHERE p.connection_id=p_connection AND p.campaign_id=a.campaign_id AND p.state='applied' AND EXISTS(SELECT FROM jsonb_array_elements(p.plan->'groups') g WHERE g->>'groupId'=p_group) ORDER BY p.version DESC,p.created_at DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND OR review.id<>a.plan_id OR review.version<>a.plan_version OR review.plan_hash<>a.plan_hash OR EXISTS(SELECT FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE connection_id=p_connection AND campaign_id=a.campaign_id AND state IN('reserved','sending','unknown')) THEN RETURN false;END IF;
 IF jsonb_typeof(review.cohort_proof->'selectedPeers') IS DISTINCT FROM 'array' OR (SELECT count(*) FROM kitsnode_autobid_admin.advertising_profiles p WHERE p.connection_id=p_connection AND p.campaign_id=a.campaign_id AND p.generation=c.delegation_generation AND p.selected AND p.deleted_at IS NULL)<>jsonb_array_length(review.cohort_proof->'selectedPeers') OR EXISTS(SELECT FROM jsonb_array_elements(review.cohort_proof->'selectedPeers') e WHERE NOT EXISTS(SELECT FROM kitsnode_autobid_admin.advertising_profiles p WHERE p.id=(e->>'profileId')::uuid AND p.connection_id=p_connection AND p.campaign_id=a.campaign_id AND p.group_id=e->>'groupId' AND p.product_id=e->>'productId' AND p.revision=(e->>'profileRevision')::bigint AND p.generation=c.delegation_generation AND p.selected AND p.deleted_at IS NULL)) THEN RETURN false;END IF;
 SELECT operation_id INTO operation FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE plan_id=review.id AND state='applied';IF NOT FOUND THEN RETURN false;END IF;
 FOR peer IN SELECT value FROM jsonb_array_elements(review.plan->'groups') LOOP
  IF NOT EXISTS(SELECT FROM kitsnode_autobid_admin.advertising_profiles p WHERE p.id=(peer->>'profileId')::uuid AND p.connection_id=p_connection AND p.campaign_id=a.campaign_id AND p.group_id=peer->>'groupId' AND p.product_id=peer->>'profileProductId' AND p.generation=c.delegation_generation AND p.revision=(peer->>'profileRevision')::bigint AND p.data->>'representativeKeyword'=peer->>'representativeKeyword' AND p.selected AND p.deleted_at IS NULL) THEN RETURN false;END IF;
  SELECT * INTO own FROM kitsnode_autobid_admin.cross_exclusion_ownership WHERE connection_id=p_connection AND delegation_generation=c.delegation_generation AND campaign_id=a.campaign_id AND group_id=peer->>'groupId' FOR UPDATE;
  SELECT count(*) INTO applied FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=operation AND group_id=peer->>'groupId' AND state='applied';
  IF NOT FOUND OR own.target_id IS DISTINCT FROM peer->>'expectedTargetId' OR own.revision IS DISTINCT FROM (peer->>'ownershipRevision')::bigint+applied THEN RETURN false;END IF;
  SELECT coalesce(jsonb_agg(d.value ORDER BY d.ordinality),'[]'::jsonb) INTO expected_owned FROM jsonb_array_elements(peer->'desiredManaged') WITH ORDINALITY d(value,ordinality)
   WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(review.snapshots->(peer->>'groupId')) m WHERE m->>'keyword'=d.value->>'keyword' AND m->>'matchType'=d.value->>'matchType' AND NOT EXISTS(SELECT FROM jsonb_array_elements(peer->'managedRows') old WHERE old->>'keyword'=m->>'keyword' AND old->>'matchType'=m->>'matchType'));
  IF NOT(own.managed_rows @> expected_owned AND expected_owned @> own.managed_rows) THEN RETURN false;END IF;
  IF own.group_id=p_group AND own.revision<>a.ownership_revision THEN RETURN false;END IF;
 END LOOP;
 UPDATE kitsnode_autobid_admin.cross_exclusion_start_attestations SET state='consumed',consumed_at_ms=ms WHERE id=a.id AND state='issued' AND expires_at_ms>ms;GET DIAGNOSTICS changed=ROW_COUNT;RETURN changed=1;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.cross_exclusion_profile_start_ready(uuid,uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
