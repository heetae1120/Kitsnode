-- Explicit campaign userLock changes. A pending or unknown switch fences
-- automatic-bid starts until its result is settled. No raw runtime grants.
CREATE TABLE kitsnode_autobid_admin.campaign_advertising_intents (
 operation_id uuid PRIMARY KEY,actor_id uuid NOT NULL,session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 campaign_id text NOT NULL,
 binding jsonb NOT NULL,request_fingerprint text NOT NULL CHECK(request_fingerprint ~ '^[a-f0-9]{64}$'),
 expected_enabled boolean NOT NULL,desired_enabled boolean NOT NULL,
 state text NOT NULL CHECK(state IN('reserved','sending','applied','unknown','blocked')),
 observed_enabled boolean,reason text CHECK(reason IS NULL OR reason ~ '^[a-z0-9_]{1,100}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),consumed_at timestamptz,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(state NOT IN('sending','applied','unknown') OR consumed_at IS NOT NULL)
);
CREATE UNIQUE INDEX campaign_advertising_one_unresolved ON kitsnode_autobid_admin.campaign_advertising_intents(connection_id,campaign_id) WHERE state IN('reserved','sending','unknown');
ALTER TABLE kitsnode_autobid_admin.campaign_advertising_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_admin.campaign_advertising_intents FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE FUNCTION kitsnode_autobid_admin.campaign_advertising_action(p_actor uuid,p_session uuid,p_expires bigint,p_action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record;subject record;blocks record;owner uuid;c kitsnode_autobid_admin.connections%rowtype;
 row kitsnode_autobid_admin.campaign_advertising_intents%rowtype;connection uuid;campaign text;operation uuid;b jsonb;bytes bytea;hex text;generation uuid;current_binding jsonb;is_running boolean;in_flight boolean;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_action IS NULL OR p_action NOT IN('state','reserve','consume','finish') OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR NOT(p ?& ARRAY['connectionId','campaignId']) THEN RETURN NULL;END IF;
 IF p-ARRAY['connectionId','campaignId','operationId','binding','requestFingerprint','expectedEnabled','desiredEnabled','outcome','observedEnabled','reason']<>'{}'::jsonb THEN RETURN NULL;END IF;
 connection:=(p->>'connectionId')::uuid;campaign:=p->>'campaignId';
 IF connection IS NULL OR campaign IS NULL OR campaign!~'^cmp-[A-Za-z0-9-]{1,100}$' THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();IF registry.ready IS DISTINCT FROM true OR NOT(p_actor=ANY(registry.ids)) THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);IF subject.present IS DISTINCT FROM true OR (p_action<>'finish' AND subject.healthy IS DISTINCT FROM true) OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
 SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(p_actor);IF p_action<>'finish' AND (blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false) THEN RETURN NULL;END IF;
 SELECT owner_id INTO owner FROM kitsnode_autobid_admin.connections WHERE id=connection;IF NOT FOUND THEN RETURN NULL;END IF;
 IF owner IS NOT NULL AND owner<>p_actor THEN
  SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(owner);IF subject.present IS DISTINCT FROM true OR (p_action<>'finish' AND subject.healthy IS DISTINCT FROM true) THEN RETURN NULL;END IF;
  SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(owner);IF p_action<>'finish' AND (blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false) THEN RETURN NULL;END IF;
 END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.lock_connection(connection);IF NOT FOUND OR c.owner_id IS DISTINCT FROM owner THEN RETURN NULL;END IF;
 IF p_action<>'finish' THEN
  IF NOT c.active OR NOT c.read_allowed OR c.delegation_expires_at<=clock_timestamp() OR p_action<>'state' AND NOT c.write_allowed THEN RETURN NULL;END IF;
  IF NOT EXISTS(SELECT FROM kitsnode_autobid_admin.product_targets WHERE connection_id=c.id AND campaign_id=campaign AND active AND connection_generation=c.connection_generation AND delegation_generation=c.delegation_generation) THEN RETURN NULL;END IF;
  PERFORM id FROM kitsnode_autobid_execution.rules WHERE connection_id=c.id AND campaign_id=campaign ORDER BY id FOR UPDATE;
  SELECT EXISTS(SELECT FROM kitsnode_autobid_execution.rules WHERE connection_id=c.id AND campaign_id=campaign AND running) INTO is_running;
  SELECT EXISTS(SELECT FROM kitsnode_autobid_execution.attempts a JOIN kitsnode_autobid_execution.rules r ON r.id=a.rule_id WHERE r.connection_id=c.id AND r.campaign_id=campaign AND a.state IN('claimed','sending','consumed','paused','unconfirmed')) INTO in_flight;
  IF p_action='state' THEN RETURN jsonb_build_object('ok',true,'automationRunning',is_running,'inFlight',in_flight);END IF;
  IF is_running OR in_flight THEN RETURN jsonb_build_object('ok',false,'reason','automation_stop_required');END IF;
 END IF;
 operation:=(p->>'operationId')::uuid;b:=p->'binding';IF operation IS NULL OR jsonb_typeof(b) IS DISTINCT FROM 'object' OR jsonb_typeof(p->'requestFingerprint') IS DISTINCT FROM 'string' OR p->>'requestFingerprint'!~'^[a-f0-9]{64}$' THEN RETURN NULL;END IF;
 IF p_action<>'finish' THEN
  bytes:=sha256(convert_to('kitsnode-admin-registry','UTF8')||decode('00','hex')||convert_to('{"version":'||to_json(registry.version::text)::text||',"ids":'||array_to_json(registry.ids)::text||'}','UTF8'));
  bytes:=set_byte(set_byte(substring(bytes FROM 1 FOR 16),6,(get_byte(bytes,6)&15)|128),8,(get_byte(bytes,8)&63)|128);hex:=encode(bytes,'hex');generation:=(substr(hex,1,8)||'-'||substr(hex,9,4)||'-'||substr(hex,13,4)||'-'||substr(hex,17,4)||'-'||substr(hex,21,12))::uuid;
  current_binding:=jsonb_build_object('ownerId',c.owner_id,'connectionId',c.id,'customerId',c.customer_id,'adAccountId',c.ad_account_id,'connectionRevision',c.revision,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'authorityGeneration',generation,'readAllowed',true,'writeAllowed',true,'automationRunning',false,'inFlight',false);
  IF b<>current_binding THEN RETURN NULL;END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('campaign-advertising:'||connection::text||':'||campaign,0));
 SELECT * INTO row FROM kitsnode_autobid_admin.campaign_advertising_intents WHERE operation_id=operation FOR UPDATE;
 IF row.operation_id IS NOT NULL AND (row.actor_id<>p_actor OR row.session_id<>p_session OR row.connection_id<>connection OR row.campaign_id<>campaign OR row.binding<>b OR row.request_fingerprint<>p->>'requestFingerprint') THEN RETURN jsonb_build_object('ok',false,'reason','operation_conflict');END IF;
 IF p_action='reserve' THEN
  IF jsonb_typeof(p->'expectedEnabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p->'desiredEnabled') IS DISTINCT FROM 'boolean' THEN RETURN NULL;END IF;
  IF row.operation_id IS NOT NULL THEN IF row.expected_enabled IS DISTINCT FROM (p->>'expectedEnabled')::boolean OR row.desired_enabled IS DISTINCT FROM (p->>'desiredEnabled')::boolean THEN RETURN jsonb_build_object('ok',false,'reason','operation_conflict');END IF;RETURN jsonb_build_object('ok',true,'state',row.state,'replayed',true);END IF;
  IF EXISTS(SELECT FROM kitsnode_autobid_admin.campaign_advertising_intents WHERE connection_id=connection AND campaign_id=campaign AND state IN('reserved','sending','unknown')) THEN RETURN jsonb_build_object('ok',false,'reason','campaign_unresolved');END IF;
  INSERT INTO kitsnode_autobid_admin.campaign_advertising_intents(operation_id,actor_id,session_id,connection_id,campaign_id,binding,request_fingerprint,expected_enabled,desired_enabled,state) VALUES(operation,p_actor,p_session,connection,campaign,b,p->>'requestFingerprint',(p->>'expectedEnabled')::boolean,(p->>'desiredEnabled')::boolean,'reserved');RETURN jsonb_build_object('ok',true,'state','reserved','replayed',false);
 ELSIF p_action='consume' THEN
  IF row.operation_id IS NULL OR row.state<>'reserved' THEN RETURN jsonb_build_object('ok',false,'reason','intent_unavailable');END IF;
  UPDATE kitsnode_autobid_admin.campaign_advertising_intents SET state='sending',consumed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE operation_id=operation;RETURN jsonb_build_object('ok',true,'consumed',true);
 ELSE
  IF row.operation_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','intent_unavailable');END IF;
  IF p->>'outcome' IS NULL OR p->>'outcome' NOT IN('applied','unknown','blocked') OR p ? 'reason' AND p->>'reason'!~'^[a-z0-9_]{1,100}$' THEN RETURN NULL;END IF;
  IF row.state NOT IN('reserved','sending') THEN IF row.state=p->>'outcome' AND row.observed_enabled IS NOT DISTINCT FROM (p->>'observedEnabled')::boolean AND row.reason IS NOT DISTINCT FROM p->>'reason' THEN RETURN jsonb_build_object('ok',true,'replayed',true);END IF;RETURN jsonb_build_object('ok',false,'reason','operation_conflict');END IF;
  IF row.state='reserved' AND p->>'outcome'<>'blocked' OR p->>'outcome'='applied' AND row.desired_enabled IS DISTINCT FROM (p->>'observedEnabled')::boolean THEN RETURN jsonb_build_object('ok',false,'reason','invalid_outcome');END IF;
  UPDATE kitsnode_autobid_admin.campaign_advertising_intents SET state=p->>'outcome',observed_enabled=(p->>'observedEnabled')::boolean,reason=p->>'reason',updated_at=clock_timestamp() WHERE operation_id=operation;RETURN jsonb_build_object('ok',true);
 END IF;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.campaign_advertising_action(uuid,uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.campaign_advertising_action(uuid,uuid,bigint,text,jsonb) TO kitsnode_autobid_config_server;

CREATE FUNCTION kitsnode_autobid_admin.enforce_campaign_advertising_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.running IS DISTINCT FROM true THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' THEN IF OLD.running IS TRUE THEN RETURN NEW;END IF;END IF;
 PERFORM id FROM kitsnode_autobid_admin.connections WHERE id=NEW.connection_id FOR UPDATE;
 IF EXISTS(SELECT FROM kitsnode_autobid_admin.campaign_advertising_intents WHERE connection_id=NEW.connection_id AND campaign_id=NEW.campaign_id AND state IN('reserved','sending','unknown')) THEN RAISE EXCEPTION 'campaign_advertising_unresolved' USING ERRCODE='55000';END IF;
 RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.enforce_campaign_advertising_fence() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TRIGGER enforce_campaign_advertising_fence BEFORE INSERT OR UPDATE OF running ON kitsnode_autobid_execution.rules FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.enforce_campaign_advertising_fence();

-- Serialize all three lifecycle write journals on the authoritative connection
-- row. Existing RPCs already acquire this lock, and these row triggers also
-- protect direct owner fixtures; sending/unknown remains a durable fence.
CREATE FUNCTION kitsnode_autobid_admin.enforce_campaign_lifecycle_intent_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.state NOT IN('reserved','sending','unknown') THEN RETURN NEW;END IF;
 PERFORM id FROM kitsnode_autobid_admin.connections WHERE id=NEW.connection_id FOR UPDATE;
 IF TG_TABLE_NAME<>'campaign_advertising_intents' AND EXISTS(SELECT FROM kitsnode_autobid_admin.campaign_advertising_intents WHERE connection_id=NEW.connection_id AND campaign_id=NEW.campaign_id AND state IN('reserved','sending','unknown')) THEN RAISE EXCEPTION 'campaign_advertising_unresolved' USING ERRCODE='55000';END IF;
 IF TG_TABLE_NAME='campaign_advertising_intents' AND (
 EXISTS(SELECT FROM kitsnode_autobid_admin.group_advertising_intents WHERE connection_id=NEW.connection_id AND campaign_id=NEW.campaign_id AND state IN('reserved','sending','unknown')) OR
 EXISTS(SELECT FROM kitsnode_autobid_admin.campaign_budget_intents WHERE connection_id=NEW.connection_id AND campaign_id=NEW.campaign_id AND state IN('reserved','sending','unknown'))
 ) THEN RAISE EXCEPTION 'campaign_lifecycle_unresolved' USING ERRCODE='55000';END IF;
 RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.enforce_campaign_lifecycle_intent_fence() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TRIGGER enforce_campaign_lifecycle_intent_fence BEFORE INSERT OR UPDATE OF state ON kitsnode_autobid_admin.campaign_advertising_intents FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.enforce_campaign_lifecycle_intent_fence();
CREATE TRIGGER enforce_campaign_lifecycle_intent_fence BEFORE INSERT OR UPDATE OF state ON kitsnode_autobid_admin.group_advertising_intents FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.enforce_campaign_lifecycle_intent_fence();
CREATE TRIGGER enforce_campaign_lifecycle_intent_fence BEFORE INSERT OR UPDATE OF state ON kitsnode_autobid_admin.campaign_budget_intents FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.enforce_campaign_lifecycle_intent_fence();
