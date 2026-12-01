-- Explicit administrator control only. Does not enable gate or issue bids.
CREATE FUNCTION kitsnode_autobid_admin.canonical_control_json(value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE jsonb_typeof(value)
 WHEN 'object' THEN '{'||coalesce((SELECT string_agg(to_jsonb(key)::text||':'||kitsnode_autobid_admin.canonical_control_json(val),',' ORDER BY key COLLATE "C") FROM jsonb_each(value) e(key,val)),'')||'}'
 WHEN 'array' THEN '['||coalesce((SELECT string_agg(kitsnode_autobid_admin.canonical_control_json(val),',' ORDER BY ord) FROM jsonb_array_elements(value) WITH ORDINALITY e(val,ord)),'')||']'
 ELSE value::text END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.canonical_control_json(jsonb) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;

CREATE FUNCTION kitsnode_autobid_admin.execution_control(
 p_actor uuid,p_session uuid,p_expires bigint,p_connection uuid,p_product text,p_action text,
 p_operation uuid DEFAULT NULL,p_review jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record; subject record; blocks record; ref uuid; owner_ok boolean:=false;
 c kitsnode_autobid_admin.connections%rowtype; t kitsnode_autobid_admin.product_targets%rowtype;
 r kitsnode_autobid_execution.rules%rowtype; a kitsnode_autobid_execution.rule_approvals%rowtype;
 e kitsnode_autobid_execution.reported_daily_spend%rowtype; op kitsnode_autobid_execution.control_operations%rowtype;
 today date; now_ms bigint; cost bigint; observed bigint; settings jsonb; fingerprint text;
 reason text:='not_configured'; busy boolean:=false; flight boolean:=false; gate_on boolean:=false; result jsonb;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_connection IS NULL OR p_product IS NULL OR p_product !~ '^nad-[A-Za-z0-9-]{1,100}$'
  OR p_action IS NULL OR p_action NOT IN('status','start','stop') THEN RETURN NULL; END IF;
 IF (p_action='status' AND (p_operation IS NOT NULL OR p_review IS NOT NULL))
  OR (p_action<>'status' AND p_operation IS NULL)
  OR (p_action='stop' AND (jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR NOT(p_review ? 'ruleId') OR p_review-ARRAY['ruleId']<>'{}'::jsonb))
  OR (p_action='start' AND (jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR NOT(p_review ?& ARRAY['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs'])
    OR p_review-ARRAY['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs']<>'{}'::jsonb)) THEN RETURN NULL; END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 IF registry.ready IS DISTINCT FROM true OR NOT(p_actor=ANY(registry.ids)) THEN RETURN NULL; END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);
 IF subject.present IS DISTINCT FROM true OR subject.healthy IS DISTINCT FROM true OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL; END IF;
 SELECT owner_id INTO ref FROM kitsnode_autobid_admin.connections WHERE id=p_connection;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF ref IS NOT NULL THEN
  SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(ref);
  SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(ref);
  owner_ok:=subject.present IS TRUE AND subject.healthy IS TRUE AND blocks.legacy_blocked IS FALSE AND blocks.current_blocked IS FALSE;
 END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=p_connection FOR UPDATE;
 IF NOT FOUND OR c.owner_id IS DISTINCT FROM ref THEN RETURN NULL; END IF;
 SELECT * INTO r FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection AND product_id=p_product FOR UPDATE;
 SELECT * INTO t FROM kitsnode_autobid_admin.product_targets WHERE connection_id=p_connection AND product_id=p_product FOR SHARE;
 now_ms:=floor(extract(epoch FROM clock_timestamp())*1000);today:=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
 IF r.id IS NOT NULL THEN
  settings:=jsonb_build_object('connectionId',r.connection_id,'customerId',r.customer_id,'connectionGeneration',r.connection_generation,'delegationGeneration',r.delegation_generation,
    'adminRegistryVersion',r.admin_registry_version,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id,'minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'dailyBudgetWon',r.daily_budget_won,'windows',r.windows,'singleWriterAgreement',r.single_writer_agreement);
  fingerprint:=encode(sha256(convert_to(kitsnode_autobid_admin.canonical_control_json(settings),'UTF8')),'hex');
  SELECT * INTO a FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=r.id AND active FOR SHARE;
  SELECT enabled INTO gate_on FROM kitsnode_autobid_execution.gate WHERE singleton FOR SHARE;
  SELECT EXISTS(SELECT FROM kitsnode_autobid_execution.attempts WHERE customer_id=r.customer_id AND product_id=r.product_id AND state IN('claimed','sending','consumed','paused','unconfirmed')),
   EXISTS(SELECT FROM kitsnode_autobid_execution.attempts WHERE rule_id=r.id AND state IN('sending','consumed','unconfirmed')) INTO busy,flight;
  SELECT * INTO e FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=p_connection AND product_id=p_product FOR SHARE;
  IF e.day_kst=today AND e.owner_id=c.owner_id AND e.customer_id=c.customer_id AND e.ad_account_id=c.ad_account_id AND e.connection_revision=c.revision
   AND e.connection_generation=c.connection_generation AND e.delegation_generation=c.delegation_generation AND e.registry_version=registry.version
   AND e.campaign_id=r.campaign_id AND e.group_id=r.group_id AND e.observed_at_ms<=now_ms
   AND (to_timestamp(e.observed_at_ms/1000.0) AT TIME ZONE 'Asia/Seoul')::date=today THEN cost:=e.spend_won;observed:=e.observed_at_ms; END IF;
  reason:=CASE
   WHEN NOT owner_ok OR NOT c.active OR c.delegation_expires_at<=clock_timestamp() OR r.customer_id<>c.customer_id OR r.connection_generation<>c.connection_generation OR r.delegation_generation<>c.delegation_generation OR r.admin_registry_version<>registry.version THEN 'authority_changed'
   WHEN NOT c.write_allowed THEN 'permission_required'
   WHEN NOT c.read_allowed OR t.active IS DISTINCT FROM true OR t.connection_generation<>c.connection_generation OR t.delegation_generation<>c.delegation_generation OR t.campaign_id<>r.campaign_id OR t.group_id<>r.group_id OR t.verified_until<=clock_timestamp() THEN 'target_unverified'
   WHEN gate_on IS DISTINCT FROM true THEN 'execution_disabled'
   WHEN NOT r.single_writer_agreement THEN 'agreement_required'
   WHEN a.id IS NULL OR a.rule_version<>r.rule_version OR a.connection_generation<>r.connection_generation OR a.delegation_generation<>r.delegation_generation OR a.approved_by<>p_actor OR a.settings_fingerprint<>fingerprint OR a.expires_at<=clock_timestamp() THEN 'approval_required'
   WHEN r.daily_budget_won=0 OR cost>=r.daily_budget_won OR (r.stop_reason='daily_budget_reached' AND r.stop_day=today) THEN 'budget_reached'
   WHEN cost IS NULL THEN 'budget_unavailable'
   WHEN busy THEN 'unresolved_attempt'
   WHEN r.running THEN 'already_running'
   ELSE 'none' END;
 END IF;
 IF p_action<>'status' THEN
  IF r.id IS NULL OR p_review->>'ruleId' IS DISTINCT FROM r.id::text THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,3));
  SELECT * INTO op FROM kitsnode_autobid_execution.control_operations WHERE operation_id=p_operation;
  IF op.operation_id IS NOT NULL THEN
   IF op.rule_id<>r.id OR op.actor_id<>p_actor OR op.session_id<>p_session OR op.kind<>p_action OR op.payload IS DISTINCT FROM p_review
    OR (op.result->>'controlVersion')::bigint<>r.control_version OR (p_action='start' AND (NOT r.running OR reason<>'already_running')) OR (p_action='stop' AND r.running) THEN RETURN NULL; END IF;
  ELSE
   IF r.control_version>=9007199254740990 THEN RETURN NULL; END IF;
   IF p_action='start' THEN
    IF reason<>'none' OR p_review IS DISTINCT FROM jsonb_build_object('ruleId',r.id,'ruleVersion',r.rule_version,'controlVersion',r.control_version,'settingsFingerprint',fingerprint,'date',today::text,'spendWon',cost,'observedAtMs',observed) THEN RETURN NULL; END IF;
    UPDATE kitsnode_autobid_execution.rules SET running=true,control_version=control_version+1,stop_reason=NULL,updated_at=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
    reason:='already_running';
   ELSE
    UPDATE kitsnode_autobid_execution.rules SET running=false,control_version=control_version+1,stop_reason='admin_stopped',updated_at=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
    -- This does not cancel or settle an already sent request.
    IF reason='already_running' THEN reason:='none'; END IF;
   END IF;
   INSERT INTO kitsnode_autobid_execution.control_operations(operation_id,rule_id,actor_id,session_id,kind,payload,result)
    VALUES(p_operation,r.id,p_actor,p_session,p_action,p_review,jsonb_build_object('controlVersion',r.control_version));
  END IF;
 END IF;
 IF NOT kitsnode_autobid_admin.subject_health(p_actor) OR NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) THEN RAISE EXCEPTION 'control_authority_expired'; END IF;
 IF p_action='start' AND (c.delegation_expires_at<=clock_timestamp() OR t.verified_until<=clock_timestamp() OR a.expires_at<=clock_timestamp() OR NOT kitsnode_autobid_admin.subject_health(ref)
  OR today<>(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date) THEN RAISE EXCEPTION 'control_authority_expired'; END IF;
 RETURN jsonb_build_object('ruleId',r.id,'ruleVersion',r.rule_version,'controlVersion',r.control_version,'running',coalesce(r.running,false),
  'stopReason',CASE WHEN r.stop_reason IS NULL THEN NULL WHEN r.stop_reason IN('admin_stopped','daily_budget_reached') THEN r.stop_reason WHEN r.stop_reason LIKE '%review%' THEN 'review_required' ELSE 'other' END,
  'startAllowed',reason='none','blockReason',reason,'settingsFingerprint',fingerprint,'date',today::text,'spendWon',cost,'observedAtMs',observed,'dailyBudgetWon',r.daily_budget_won,'inFlight',flight,
  'settings',CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'windows',r.windows,'singleWriterAgreement',r.single_writer_agreement) END);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.execution_control(uuid,uuid,bigint,uuid,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.execution_control(uuid,uuid,bigint,uuid,text,text,uuid,jsonb) TO kitsnode_autobid_config_server;
