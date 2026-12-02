-- Explicit draft preparation and separate exact approval. No gate or bid writes.
CREATE TABLE kitsnode_autobid_execution.rule_preparations(
 id uuid PRIMARY KEY, actor_id uuid NOT NULL,session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE CASCADE,
 product_id text NOT NULL, binding jsonb NOT NULL, settings jsonb NOT NULL,
 rule_id uuid NOT NULL,rule_version bigint NOT NULL,control_version bigint NOT NULL,
 current_bid integer NOT NULL CHECK(current_bid BETWEEN 50 AND 100000 AND current_bid%10=0),
 observed_at_ms bigint NOT NULL,expires_at_ms bigint NOT NULL,stage text NOT NULL CHECK(stage IN('prepared','saved','approved')),
 save_operation uuid,approve_operation uuid,approval_expires_at_ms bigint,
 CHECK(expires_at_ms>observed_at_ms AND expires_at_ms-observed_at_ms<=120000),
 UNIQUE(actor_id,session_id,connection_id,product_id)
);
CREATE INDEX rule_preparations_expiry ON kitsnode_autobid_execution.rule_preparations(expires_at_ms,id);
ALTER TABLE kitsnode_autobid_execution.rule_preparations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_execution.rule_preparations FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE FUNCTION kitsnode_autobid_admin.clear_rule_preparations() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN DELETE FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=NEW.id;RETURN NEW;END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.clear_rule_preparations() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TRIGGER clear_rule_preparations_on_change AFTER UPDATE OF active,read_allowed,configure_allowed,write_allowed,owner_id,revision,connection_generation,delegation_generation,delegation_expires_at ON kitsnode_autobid_admin.connections FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.clear_rule_preparations();
CREATE FUNCTION kitsnode_autobid_admin.purge_rule_preparations(p_limit integer DEFAULT 1000) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE removed integer;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid_limit';END IF;
 WITH expired AS(SELECT id FROM kitsnode_autobid_execution.rule_preparations WHERE expires_at_ms<=floor(extract(epoch FROM clock_timestamp())*1000) ORDER BY expires_at_ms,id LIMIT p_limit FOR UPDATE SKIP LOCKED)
 DELETE FROM kitsnode_autobid_execution.rule_preparations p USING expired e WHERE p.id=e.id;
 GET DIAGNOSTICS removed=ROW_COUNT;RETURN removed;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.purge_rule_preparations(integer) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE FUNCTION kitsnode_autobid_admin.rule_preparation(p_actor uuid,p_session uuid,p_expires bigint,p_connection uuid,p_product text,p_action text,p_input jsonb,p_observation jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record;subject record;blocks record;owner_ref uuid;
 c kitsnode_autobid_admin.connections%rowtype;t kitsnode_autobid_admin.product_targets%rowtype;d kitsnode_autobid_admin.product_drafts%rowtype;
 r kitsnode_autobid_execution.rules%rowtype;s kitsnode_autobid_execution.rule_preparations%rowtype;a kitsnode_autobid_execution.rule_approvals%rowtype;
 ms bigint;binding jsonb;settings jsonb;rule_settings jsonb;fingerprint text;bid integer;observed bigint;operation uuid;approval_expiry bigint;candidate uuid;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_connection IS NULL OR p_product IS NULL OR p_product !~ '^nad-[A-Za-z0-9-]{1,100}$'
 OR p_action IS NULL OR p_action NOT IN('context','prepare','save','approve') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 IF registry.ready IS DISTINCT FROM true OR NOT(p_actor=ANY(registry.ids)) THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);
 IF subject.present IS DISTINCT FROM true OR subject.healthy IS DISTINCT FROM true OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
 SELECT owner_id INTO owner_ref FROM kitsnode_autobid_admin.connections WHERE id=p_connection;
 IF NOT FOUND OR owner_ref IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(owner_ref);SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(owner_ref);
 IF subject.present IS DISTINCT FROM true OR subject.healthy IS DISTINCT FROM true OR blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false THEN RETURN NULL;END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=p_connection FOR UPDATE;
 IF NOT FOUND OR c.owner_id IS DISTINCT FROM owner_ref OR NOT c.active OR NOT c.read_allowed OR NOT c.configure_allowed OR NOT c.write_allowed OR c.delegation_expires_at<=clock_timestamp() THEN RETURN NULL;END IF;
 SELECT * INTO d FROM kitsnode_autobid_admin.product_drafts WHERE connection_id=p_connection AND product_id=p_product FOR SHARE;
 IF NOT FOUND OR d.generation<>c.delegation_generation OR NOT kitsnode_autobid_admin.valid_settings(d.settings) OR d.settings->'dailyBudget'='null'::jsonb THEN RETURN NULL;END IF;
 SELECT * INTO r FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection AND product_id=p_product FOR UPDATE;
 SELECT * INTO t FROM kitsnode_autobid_admin.product_targets WHERE connection_id=p_connection AND product_id=p_product FOR SHARE;
 IF NOT FOUND OR NOT t.active OR t.connection_generation<>c.connection_generation OR t.delegation_generation<>c.delegation_generation OR t.verified_until<=clock_timestamp() THEN RETURN NULL;END IF;
 IF coalesce(r.running,false) OR EXISTS(SELECT FROM kitsnode_autobid_execution.attempts WHERE (customer_id=c.customer_id OR rule_id=r.id) AND product_id=p_product AND state IN('claimed','sending','consumed','paused','unconfirmed')) THEN RETURN NULL;END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000);
 binding:=jsonb_build_object('ownerId',c.owner_id,'customerId',c.customer_id,'adAccountId',c.ad_account_id,'connectionId',c.id,'connectionRevision',c.revision,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'registryVersion',registry.version,'campaignId',t.campaign_id,'groupId',t.group_id,'productId',p_product,'draftGeneration',d.generation,'draftRevision',d.revision);
 settings:=jsonb_build_object('connectionId',c.id,'customerId',c.customer_id,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'adminRegistryVersion',registry.version,'campaignId',t.campaign_id,'groupId',t.group_id,'productId',p_product,'minBid',(d.settings->>'minBid')::integer,'maxBid',(d.settings->>'maxBid')::integer,'maxChange',(d.settings->>'maxChange')::integer,'dailyBudgetWon',(d.settings->>'dailyBudget')::bigint,'windows',d.settings->'windows','singleWriterAgreement',true);
 fingerprint:=encode(sha256(convert_to(kitsnode_autobid_admin.canonical_control_json(settings),'UTF8')),'hex');
 IF r.id IS NOT NULL THEN
  rule_settings:=jsonb_build_object('connectionId',r.connection_id,'customerId',r.customer_id,'connectionGeneration',r.connection_generation,'delegationGeneration',r.delegation_generation,'adminRegistryVersion',r.admin_registry_version,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id,'minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'dailyBudgetWon',r.daily_budget_won,'windows',r.windows,'singleWriterAgreement',r.single_writer_agreement);
 END IF;

 IF p_action='context' THEN
  IF p_input<>'{}'::jsonb THEN
   IF NOT(p_input ? 'preparationId') OR p_input-ARRAY['preparationId']<>'{}'::jsonb THEN RETURN NULL;END IF;
   SELECT * INTO s FROM kitsnode_autobid_execution.rule_preparations WHERE id=(p_input->>'preparationId')::uuid AND actor_id=p_actor AND session_id=p_session AND connection_id=p_connection AND product_id=p_product FOR UPDATE;
   IF NOT FOUND OR s.expires_at_ms<=ms OR s.binding<>binding OR s.settings<>settings THEN RETURN NULL;END IF;
   IF s.stage='prepared' AND (coalesce(r.id,s.rule_id)<>s.rule_id OR coalesce(r.rule_version,-1)<>s.rule_version OR coalesce(r.control_version,-1)<>s.control_version) THEN RETURN NULL;END IF;
   IF s.stage<>'prepared' AND (r.id IS DISTINCT FROM s.rule_id OR r.rule_version<>s.rule_version OR r.control_version<>s.control_version OR rule_settings IS DISTINCT FROM s.settings OR r.confirmed_bid<>s.current_bid) THEN RETURN NULL;END IF;
  END IF;
  IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() OR t.verified_until<=clock_timestamp() THEN RETURN NULL;END IF;
  RETURN binding||jsonb_build_object('settings',settings,'ruleId',r.id,'ruleVersion',coalesce(r.rule_version,-1),'controlVersion',coalesce(r.control_version,-1));
 END IF;
 IF jsonb_typeof(p_observation) IS DISTINCT FROM 'object' OR p_observation-ARRAY['binding','bid','observedAtMs','useGroupBid','source']<>'{}'::jsonb OR NOT(p_observation ?& ARRAY['binding','bid','observedAtMs','useGroupBid','source']) OR p_observation->'binding'<>binding OR (p_observation->>'source') IS DISTINCT FROM 'naver_searchad' OR p_observation->'useGroupBid'<>'false'::jsonb THEN RETURN NULL;END IF;
 IF jsonb_typeof(p_observation->'bid') IS DISTINCT FROM 'number' OR p_observation->>'bid' !~ '^[0-9]{2,6}$' OR jsonb_typeof(p_observation->'observedAtMs') IS DISTINCT FROM 'number' OR p_observation->>'observedAtMs' !~ '^[0-9]{1,16}$' THEN RETURN NULL;END IF;
 bid:=(p_observation->>'bid')::integer;observed:=(p_observation->>'observedAtMs')::bigint;
 IF bid NOT BETWEEN 50 AND 100000 OR bid%10<>0 OR observed>ms OR ms-observed>30000 THEN RETURN NULL;END IF;
 IF p_action='prepare' THEN
  IF p_input<>'{}'::jsonb THEN RETURN NULL;END IF;
  PERFORM kitsnode_autobid_admin.purge_rule_preparations(1000);
  DELETE FROM kitsnode_autobid_execution.rule_preparations WHERE actor_id=p_actor AND session_id=p_session AND connection_id=p_connection AND product_id=p_product;
  INSERT INTO kitsnode_autobid_execution.rule_preparations(id,actor_id,session_id,connection_id,product_id,binding,settings,rule_id,rule_version,control_version,current_bid,observed_at_ms,expires_at_ms,stage)
   VALUES(gen_random_uuid(),p_actor,p_session,p_connection,p_product,binding,settings,coalesce(r.id,gen_random_uuid()),coalesce(r.rule_version,-1),coalesce(r.control_version,-1),bid,observed,least(observed+120000,p_expires,floor(extract(epoch FROM c.delegation_expires_at)*1000)::bigint),'prepared') RETURNING * INTO s;
 ELSE
  IF p_action='save' AND (NOT(p_input ?& ARRAY['preparationId','operationId','settingsFingerprint','singleWriterAgreement']) OR p_input-ARRAY['preparationId','operationId','settingsFingerprint','singleWriterAgreement']<>'{}'::jsonb OR p_input->'singleWriterAgreement'<>'true'::jsonb) THEN RETURN NULL;END IF;
  IF p_action='approve' AND (NOT(p_input ?& ARRAY['preparationId','operationId','ruleId','ruleVersion','controlVersion','settingsFingerprint','evidenceRef','termsVersion','expiresAtMs','confirmed']) OR p_input-ARRAY['preparationId','operationId','ruleId','ruleVersion','controlVersion','settingsFingerprint','evidenceRef','termsVersion','expiresAtMs','confirmed']<>'{}'::jsonb OR p_input->'confirmed'<>'true'::jsonb) THEN RETURN NULL;END IF;
  SELECT * INTO s FROM kitsnode_autobid_execution.rule_preparations WHERE id=(p_input->>'preparationId')::uuid AND actor_id=p_actor AND session_id=p_session AND connection_id=p_connection AND product_id=p_product FOR UPDATE;
  IF NOT FOUND OR s.expires_at_ms<=ms OR s.binding<>binding OR s.settings<>settings OR s.current_bid<>bid OR (p_input->>'settingsFingerprint') IS DISTINCT FROM fingerprint THEN RETURN NULL;END IF;
  operation:=(p_input->>'operationId')::uuid;IF operation IS NULL THEN RETURN NULL;END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(operation::text,31));
  IF EXISTS(SELECT FROM kitsnode_autobid_execution.rule_preparations WHERE id<>s.id AND (save_operation=operation OR approve_operation=operation)) THEN RETURN NULL;END IF;
  IF p_action='save' THEN
   IF s.approve_operation=operation THEN RETURN NULL;END IF;
   IF s.stage='prepared' THEN
    IF coalesce(r.id,s.rule_id)<>s.rule_id OR coalesce(r.rule_version,-1)<>s.rule_version OR coalesce(r.control_version,-1)<>s.control_version OR s.rule_version>=9007199254740989 OR s.control_version>=9007199254740989 THEN RETURN NULL;END IF;
    INSERT INTO kitsnode_autobid_execution.rules(id,connection_id,customer_id,connection_generation,delegation_generation,admin_registry_version,campaign_id,group_id,product_id,rule_version,control_version,min_bid,max_bid,max_change,daily_budget_won,windows,confirmed_bid,single_writer_agreement,running)
    VALUES(s.rule_id,c.id,c.customer_id,c.connection_generation,c.delegation_generation,registry.version,t.campaign_id,t.group_id,p_product,s.rule_version+1,coalesce(r.control_version+1,0),(settings->>'minBid')::integer,(settings->>'maxBid')::integer,(settings->>'maxChange')::integer,(settings->>'dailyBudgetWon')::bigint,settings->'windows',bid,true,false)
    ON CONFLICT(id) DO UPDATE SET customer_id=excluded.customer_id,connection_generation=excluded.connection_generation,delegation_generation=excluded.delegation_generation,admin_registry_version=excluded.admin_registry_version,campaign_id=excluded.campaign_id,group_id=excluded.group_id,rule_version=excluded.rule_version,control_version=excluded.control_version,min_bid=excluded.min_bid,max_bid=excluded.max_bid,max_change=excluded.max_change,daily_budget_won=excluded.daily_budget_won,windows=excluded.windows,confirmed_bid=excluded.confirmed_bid,single_writer_agreement=true,running=false,updated_at=clock_timestamp() RETURNING * INTO r;
    UPDATE kitsnode_autobid_execution.rule_approvals SET active=false WHERE rule_id=r.id;
    UPDATE kitsnode_autobid_execution.rule_preparations SET stage='saved',save_operation=operation,rule_version=r.rule_version,control_version=r.control_version WHERE id=s.id RETURNING * INTO s;
   ELSIF s.stage<>'saved' OR s.save_operation IS DISTINCT FROM operation OR r.id IS DISTINCT FROM s.rule_id OR r.rule_version<>s.rule_version OR r.control_version<>s.control_version OR rule_settings IS DISTINCT FROM s.settings OR r.confirmed_bid<>s.current_bid THEN RETURN NULL;END IF;
  ELSE
   IF s.save_operation=operation THEN RETURN NULL;END IF;
   IF s.stage NOT IN('saved','approved') OR r.id IS DISTINCT FROM s.rule_id OR r.rule_version<>s.rule_version OR r.control_version<>s.control_version OR rule_settings IS DISTINCT FROM s.settings OR r.confirmed_bid<>s.current_bid OR r.running OR (p_input->>'ruleId') IS DISTINCT FROM r.id::text OR p_input->'ruleVersion'<>to_jsonb(r.rule_version) OR p_input->'controlVersion'<>to_jsonb(r.control_version) THEN RETURN NULL;END IF;
   IF jsonb_typeof(p_input->'evidenceRef') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'evidenceRef')) NOT BETWEEN 1 AND 500 OR length(p_input->>'evidenceRef')>500 OR p_input->>'evidenceRef' ~ '[[:cntrl:]]'
    OR jsonb_typeof(p_input->'termsVersion') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'termsVersion')) NOT BETWEEN 1 AND 100 OR length(p_input->>'termsVersion')>100 OR p_input->>'termsVersion' ~ '[[:cntrl:]]'
    OR jsonb_typeof(p_input->'expiresAtMs') IS DISTINCT FROM 'number' OR p_input->>'expiresAtMs' !~ '^[0-9]{1,16}$' THEN RETURN NULL;END IF;
   approval_expiry:=(p_input->>'expiresAtMs')::bigint;
   IF approval_expiry<=ms OR approval_expiry>floor(extract(epoch FROM c.delegation_expires_at)*1000) THEN RETURN NULL;END IF;
   IF s.stage='saved' THEN
    UPDATE kitsnode_autobid_execution.rule_approvals SET active=false WHERE rule_id=r.id;
    INSERT INTO kitsnode_autobid_execution.rule_approvals(rule_id,rule_version,connection_generation,delegation_generation,settings_fingerprint,evidence_ref,terms_version,approved_by,session_id,active,expires_at)
     VALUES(r.id,r.rule_version,c.connection_generation,c.delegation_generation,fingerprint,p_input->>'evidenceRef',p_input->>'termsVersion',p_actor,p_session,true,to_timestamp(approval_expiry/1000.0));
    UPDATE kitsnode_autobid_execution.rule_preparations SET stage='approved',approve_operation=operation,approval_expires_at_ms=approval_expiry WHERE id=s.id RETURNING * INTO s;
   ELSE
    SELECT * INTO a FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=r.id AND active FOR SHARE;
    IF s.approve_operation IS DISTINCT FROM operation OR a.id IS NULL OR a.rule_version<>r.rule_version OR a.settings_fingerprint<>fingerprint OR a.approved_by<>p_actor OR a.session_id<>p_session OR a.evidence_ref<>p_input->>'evidenceRef' OR a.terms_version<>p_input->>'termsVersion' OR floor(extract(epoch FROM a.expires_at)*1000)<>approval_expiry THEN RETURN NULL;END IF;
   END IF;
  END IF;
 END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000);
 IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() OR t.verified_until<=clock_timestamp() OR s.expires_at_ms<=ms OR ms-observed>30000 OR s.stage='approved' AND s.approval_expires_at_ms<=ms THEN RAISE EXCEPTION 'preparation_authority_expired';END IF;
 RETURN jsonb_build_object('preparationId',s.id,'stage',s.stage,'draftGeneration',d.generation,'draftRevision',d.revision,'expiresAtMs',s.expires_at_ms,'observedAtMs',s.observed_at_ms,'currentBid',s.current_bid,'ruleId',s.rule_id,'ruleVersion',s.rule_version,'controlVersion',s.control_version,'settingsFingerprint',fingerprint,'settings',jsonb_build_object('minBid',(settings->>'minBid')::integer,'maxBid',(settings->>'maxBid')::integer,'maxChange',(settings->>'maxChange')::integer,'dailyBudgetWon',(settings->>'dailyBudgetWon')::bigint,'windows',settings->'windows','singleWriterAgreement',true),'approvalExpiresAtMaxMs',floor(extract(epoch FROM c.delegation_expires_at)*1000)::bigint,'approvalExpiresAtMs',s.approval_expires_at_ms,'running',false);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.rule_preparation(uuid,uuid,bigint,uuid,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.rule_preparation(uuid,uuid,bigint,uuid,text,text,jsonb,jsonb) TO kitsnode_autobid_config_server;
