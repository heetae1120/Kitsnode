-- Server-only durable journal. Unknown/sending writes fence the campaign.
CREATE TABLE kitsnode_autobid_admin.campaign_budget_intents (
 operation_id uuid PRIMARY KEY,
 actor_id uuid NOT NULL,
 session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),
 binding jsonb NOT NULL CHECK(jsonb_typeof(binding)='object'),
 request_fingerprint text NOT NULL CHECK(request_fingerprint ~ '^[a-f0-9]{64}$'),
 expected_budget jsonb NOT NULL CHECK(jsonb_typeof(expected_budget)='object'),
 desired_budget jsonb NOT NULL CHECK(jsonb_typeof(desired_budget)='object'),
 state text NOT NULL CHECK(state IN('reserved','sending','applied','unknown','blocked')),
 observed_budget jsonb,
 reason text CHECK(reason IS NULL OR reason ~ '^[a-z0-9_]{1,100}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 consumed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(state NOT IN('sending','applied','unknown') OR consumed_at IS NOT NULL)
);
CREATE UNIQUE INDEX campaign_budget_one_unresolved ON kitsnode_autobid_admin.campaign_budget_intents(connection_id,campaign_id) WHERE state IN('reserved','sending','unknown');
ALTER TABLE kitsnode_autobid_admin.campaign_budget_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_admin.campaign_budget_intents FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE FUNCTION kitsnode_autobid_admin.campaign_budget_intent(p_actor uuid,p_session uuid,p_expires bigint,p_action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record;subject record;blocks record;owner uuid;c kitsnode_autobid_admin.connections%rowtype;
 row kitsnode_autobid_admin.campaign_budget_intents%rowtype;connection uuid;campaign text;operation uuid;b jsonb;bytes bytea;hex text;generation uuid;current_binding jsonb;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_action NOT IN('reserve','consume','finish') OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
 IF NOT(p ?& ARRAY['connectionId','campaignId','operationId','binding','requestFingerprint']) OR p-ARRAY['connectionId','campaignId','operationId','binding','requestFingerprint','expectedBudget','desiredBudget','outcome','observedBudget','reason']<>'{}'::jsonb THEN RETURN NULL;END IF;
 connection:=(p->>'connectionId')::uuid;operation:=(p->>'operationId')::uuid;campaign:=p->>'campaignId';b:=p->'binding';
 IF connection IS NULL OR operation IS NULL OR campaign IS NULL OR campaign!~'^cmp-[A-Za-z0-9-]{1,100}$' OR p->>'requestFingerprint'!~'^[a-f0-9]{64}$' OR jsonb_typeof(b) IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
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
  IF NOT c.active OR NOT c.read_allowed OR NOT c.write_allowed OR c.delegation_expires_at<=clock_timestamp() THEN RETURN NULL;END IF;
  bytes:=sha256(convert_to('kitsnode-admin-registry','UTF8')||decode('00','hex')||convert_to('{"version":'||to_json(registry.version::text)::text||',"ids":'||array_to_json(registry.ids)::text||'}','UTF8'));
  bytes:=set_byte(set_byte(substring(bytes FROM 1 FOR 16),6,(get_byte(bytes,6)&15)|128),8,(get_byte(bytes,8)&63)|128);hex:=encode(bytes,'hex');generation:=(substr(hex,1,8)||'-'||substr(hex,9,4)||'-'||substr(hex,13,4)||'-'||substr(hex,17,4)||'-'||substr(hex,21,12))::uuid;
  current_binding:=jsonb_build_object('ownerId',c.owner_id,'connectionId',c.id,'customerId',c.customer_id,'adAccountId',c.ad_account_id,'connectionRevision',c.revision,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'authorityGeneration',generation,'readAllowed',true,'writeAllowed',true);
  IF NOT(b ? 'connectionGeneration') THEN current_binding:=current_binding-'connectionGeneration';END IF;
  IF b<>current_binding THEN RETURN NULL;END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('campaign-budget:'||connection::text||':'||campaign,0));
 SELECT * INTO row FROM kitsnode_autobid_admin.campaign_budget_intents WHERE operation_id=operation FOR UPDATE;
 IF row.operation_id IS NOT NULL AND (row.actor_id<>p_actor OR row.session_id<>p_session OR row.connection_id<>connection OR row.campaign_id<>campaign OR row.binding<>b OR row.request_fingerprint<>p->>'requestFingerprint') THEN RETURN jsonb_build_object('ok',false,'reason','operation_conflict');END IF;
 IF p_action='reserve' THEN
  IF NOT(p ?& ARRAY['expectedBudget','desiredBudget']) THEN RETURN NULL;END IF;
  IF row.operation_id IS NOT NULL THEN
   IF row.expected_budget<>p->'expectedBudget' OR row.desired_budget<>p->'desiredBudget' THEN RETURN jsonb_build_object('ok',false,'reason','operation_conflict');END IF;
   RETURN jsonb_build_object('ok',true,'state',row.state,'replayed',true);
  END IF;
  IF EXISTS(SELECT FROM kitsnode_autobid_admin.campaign_budget_intents WHERE connection_id=connection AND campaign_id=campaign AND state IN('reserved','sending','unknown')) THEN RETURN jsonb_build_object('ok',false,'reason','campaign_unresolved');END IF;
  IF EXISTS(SELECT FROM jsonb_each(jsonb_build_object('a',p->'expectedBudget','b',p->'desiredBudget')) v WHERE jsonb_typeof(v.value) IS DISTINCT FROM 'object' OR v.value-ARRAY['useDailyBudget','dailyBudget']<>'{}'::jsonb OR NOT(v.value ?& ARRAY['useDailyBudget','dailyBudget']) OR jsonb_typeof(v.value->'useDailyBudget') IS DISTINCT FROM 'boolean' OR jsonb_typeof(v.value->'dailyBudget') IS DISTINCT FROM 'number' OR v.value->>'dailyBudget'!~'^(0|[1-9][0-9]{0,9})$' OR (v.value->>'dailyBudget')::bigint>1000000000 OR (v.value->>'useDailyBudget')::boolean AND (v.value->>'dailyBudget')::bigint=0) THEN RETURN NULL;END IF;
  INSERT INTO kitsnode_autobid_admin.campaign_budget_intents(operation_id,actor_id,session_id,connection_id,campaign_id,binding,request_fingerprint,expected_budget,desired_budget,state) VALUES(operation,p_actor,p_session,connection,campaign,b,p->>'requestFingerprint',p->'expectedBudget',p->'desiredBudget','reserved');
  RETURN jsonb_build_object('ok',true,'state','reserved','replayed',false);
 ELSIF p_action='consume' THEN
  IF row.operation_id IS NULL OR row.state<>'reserved' THEN RETURN jsonb_build_object('ok',false,'reason','intent_unavailable');END IF;
  UPDATE kitsnode_autobid_admin.campaign_budget_intents SET state='sending',consumed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE operation_id=operation;
  RETURN jsonb_build_object('ok',true,'consumed',true);
 ELSE
  IF row.operation_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','intent_unavailable');END IF;
  IF p->>'outcome' IS NULL OR p->>'outcome' NOT IN('applied','unknown','blocked') OR p ? 'reason' AND p->>'reason'!~'^[a-z0-9_]{1,100}$' THEN RETURN NULL;END IF;
  IF row.state NOT IN('reserved','sending') THEN
   IF row.state=p->>'outcome' AND coalesce(row.observed_budget,'null'::jsonb)=coalesce(p->'observedBudget','null'::jsonb) AND row.reason IS NOT DISTINCT FROM p->>'reason' THEN RETURN jsonb_build_object('ok',true,'replayed',true);END IF;
   RETURN jsonb_build_object('ok',false,'reason','operation_conflict');
  END IF;
  IF row.state='reserved' AND p->>'outcome'<>'blocked' OR p->>'outcome'='applied' AND row.desired_budget IS DISTINCT FROM p->'observedBudget' THEN RETURN jsonb_build_object('ok',false,'reason','invalid_outcome');END IF;
  UPDATE kitsnode_autobid_admin.campaign_budget_intents SET state=p->>'outcome',observed_budget=coalesce(p->'observedBudget','null'::jsonb),reason=p->>'reason',updated_at=clock_timestamp() WHERE operation_id=operation;
  RETURN jsonb_build_object('ok',true);
 END IF;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.campaign_budget_intent(uuid,uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.campaign_budget_intent(uuid,uuid,bigint,text,jsonb) TO kitsnode_autobid_config_server;
