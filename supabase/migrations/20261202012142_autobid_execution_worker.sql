-- Dedicated execution RPC. No gate enablement, login role or timer is created.
CREATE ROLE kitsnode_autobid_execution_worker NOLOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA kitsnode_autobid_admin TO kitsnode_autobid_execution_worker;

-- Owner-only lock/eligibility helper. Background execution consumes an exact
-- pre-existing approval; it does not rely on or create a desktop Auth session.
CREATE FUNCTION kitsnode_autobid_admin.worker_rule(p_admin uuid,p_rule uuid,p_require_eligible boolean,p_slot bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE registry record; admin_subject record; owner_subject record; blocks record; ref uuid;
 c kitsnode_autobid_admin.connections%rowtype; r kitsnode_autobid_execution.rules%rowtype;
 t kitsnode_autobid_admin.product_targets%rowtype; a kitsnode_autobid_execution.rule_approvals%rowtype;
 e kitsnode_autobid_execution.reported_daily_spend%rowtype;
 stamp timestamptz; ms bigint; today date; slot bigint; minute integer; weekday integer;
 authority boolean:=false; owner_ok boolean:=false; valid boolean:=false; gate_on boolean:=false; cost_ok boolean:=false;
 settings jsonb; fingerprint text; w jsonb; stopped bigint;
BEGIN
 IF p_admin IS NULL OR p_rule IS NULL OR p_require_eligible IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 SELECT * INTO admin_subject FROM kitsnode_autobid_admin.lock_subject(p_admin);
 authority:=registry.ready IS TRUE AND p_admin=ANY(registry.ids) AND admin_subject.present IS TRUE AND admin_subject.healthy IS TRUE;
 SELECT c0.owner_id INTO ref FROM kitsnode_autobid_execution.rules r0 JOIN kitsnode_autobid_admin.connections c0 ON c0.id=r0.connection_id WHERE r0.id=p_rule;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF ref IS NOT NULL THEN
  SELECT * INTO owner_subject FROM kitsnode_autobid_admin.lock_subject(ref);
  SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(ref);
  owner_ok:=owner_subject.present IS TRUE AND owner_subject.healthy IS TRUE AND blocks.legacy_blocked IS FALSE AND blocks.current_blocked IS FALSE;
 END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=(SELECT connection_id FROM kitsnode_autobid_execution.rules WHERE id=p_rule) FOR UPDATE;
 IF NOT FOUND OR c.owner_id IS DISTINCT FROM ref THEN RETURN NULL;END IF;
 SELECT * INTO r FROM kitsnode_autobid_execution.rules WHERE id=p_rule AND connection_id=c.id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO t FROM kitsnode_autobid_admin.product_targets WHERE connection_id=c.id AND product_id=r.product_id FOR SHARE;
 SELECT * INTO a FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=r.id AND active FOR SHARE;
 SELECT enabled INTO gate_on FROM kitsnode_autobid_execution.gate WHERE singleton FOR SHARE;
 stamp:=clock_timestamp();ms:=floor(extract(epoch FROM stamp)*1000);today:=(stamp AT TIME ZONE 'Asia/Seoul')::date;slot:=(ms/600000)*600000;
 weekday:=((extract(isodow FROM stamp AT TIME ZONE 'Asia/Seoul')::integer)-1);minute:=extract(hour FROM stamp AT TIME ZONE 'Asia/Seoul')::integer*60+extract(minute FROM stamp AT TIME ZONE 'Asia/Seoul')::integer;
 settings:=jsonb_build_object('connectionId',r.connection_id,'customerId',r.customer_id,'connectionGeneration',r.connection_generation,'delegationGeneration',r.delegation_generation,'adminRegistryVersion',r.admin_registry_version,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id,'minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'dailyBudgetWon',r.daily_budget_won,'windows',r.windows,'singleWriterAgreement',r.single_writer_agreement);
 fingerprint:=encode(sha256(convert_to(kitsnode_autobid_admin.canonical_control_json(settings),'UTF8')),'hex');
 valid:=authority AND owner_ok AND gate_on IS TRUE AND r.running AND r.single_writer_agreement
  AND c.active AND c.read_allowed AND c.write_allowed AND c.delegation_expires_at>stamp
  AND c.customer_id=r.customer_id AND c.connection_generation=r.connection_generation AND c.delegation_generation=r.delegation_generation AND r.admin_registry_version=registry.version
  AND t.active IS TRUE AND t.connection_generation=c.connection_generation AND t.delegation_generation=c.delegation_generation AND t.campaign_id=r.campaign_id AND t.group_id=r.group_id
  AND a.active IS TRUE AND a.approved_by=p_admin AND a.rule_version=r.rule_version AND a.connection_generation=r.connection_generation AND a.delegation_generation=r.delegation_generation AND a.settings_fingerprint=fingerprint AND a.expires_at>stamp;
 IF p_require_eligible THEN
  IF valid IS DISTINCT FROM true THEN RETURN NULL;END IF;
  -- The day marker is the budget latch, independent of a later stop reason.
  IF r.stop_day=today THEN
   UPDATE kitsnode_autobid_execution.rules SET running=false,control_version=control_version+1,updated_at=clock_timestamp() WHERE id=r.id;RETURN NULL;
  END IF;
  IF r.last_clock_ms IS NOT NULL AND ms<r.last_clock_ms THEN
   UPDATE kitsnode_autobid_execution.rules SET running=false,control_version=control_version+1,stop_reason='clock_reversed',updated_at=clock_timestamp() WHERE id=r.id;RETURN NULL;
  END IF;
  UPDATE kitsnode_autobid_execution.rules SET last_clock_ms=ms WHERE id=r.id;
  IF p_slot IS NOT NULL AND (p_slot<>slot OR p_slot<0 OR p_slot%600000<>0) THEN RETURN NULL;END IF;
  IF t.verified_until<=stamp OR floor(extract(epoch FROM t.verified_at)*1000)<slot THEN RETURN NULL;END IF;
  IF NOT kitsnode_autobid_admin.valid_windows(r.windows,r.min_bid,r.max_bid) THEN RETURN NULL;END IF;
  SELECT value INTO w FROM jsonb_array_elements(r.windows) WHERE (value->>'day')::integer=weekday AND (value->>'startMinute')::integer<=minute AND minute<(value->>'endMinute')::integer;
  IF w IS NULL THEN RETURN NULL;END IF;
  SELECT * INTO e FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=c.id AND product_id=r.product_id FOR SHARE;
  cost_ok:=e.day_kst=today AND e.customer_id=c.customer_id AND e.ad_account_id=c.ad_account_id AND e.owner_id=c.owner_id AND e.connection_revision=c.revision AND e.connection_generation=c.connection_generation AND e.delegation_generation=c.delegation_generation AND e.registry_version=registry.version AND e.campaign_id=r.campaign_id AND e.group_id=r.group_id AND e.observed_at_ms<=ms AND (to_timestamp(e.observed_at_ms/1000.0) AT TIME ZONE 'Asia/Seoul')::date=today;
  IF r.daily_budget_won=0 OR cost_ok IS TRUE AND e.spend_won>=r.daily_budget_won THEN
   UPDATE kitsnode_autobid_execution.rules SET running=false,control_version=control_version+1,stop_reason='daily_budget_reached',stop_day=today,updated_at=clock_timestamp() WHERE id=r.id RETURNING control_version INTO stopped;
   INSERT INTO kitsnode_autobid_execution.warnings(rule_id,control_version,day_kst,reason) VALUES(r.id,stopped,today,'daily_budget_reached') ON CONFLICT DO NOTHING;RETURN NULL;
  END IF;
  IF cost_ok IS DISTINCT FROM true THEN RETURN NULL;END IF;
 END IF;
 RETURN jsonb_build_object('approvalExpiresAtMs',floor(extract(epoch FROM a.expires_at)*1000)::bigint,'rule',to_jsonb(r),'connection',to_jsonb(c),'target',to_jsonb(t),'authority',authority,'ownerActive',owner_ok,'valid',coalesce(valid,false),'ms',ms,'day',today::text,'slot',slot,'window',w,
  'binding',jsonb_build_object('ruleId',r.id,'connectionId',c.id,'ownerId',c.owner_id,'customerId',c.customer_id,'adAccountId',c.ad_account_id,'connectionRevision',c.revision,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'adminRegistryVersion',registry.version,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id));
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.worker_rule(uuid,uuid,boolean,bigint) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server,kitsnode_autobid_execution_worker;

CREATE FUNCTION kitsnode_autobid_admin.worker_action(p_admin uuid,p_action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE x jsonb; y jsonb; item record; rows_count integer:=0; items jsonb:='[]'; last_id uuid; reference uuid;
 r kitsnode_autobid_execution.rules%rowtype;c kitsnode_autobid_admin.connections%rowtype;
 a kitsnode_autobid_execution.attempts%rowtype;proof kitsnode_autobid_admin.product_targets%rowtype;
 now_ms bigint;slot bigint;late bigint;today date;w jsonb;start_ms bigint;end_ms bigint;attempt uuid;changed integer;stopped bigint;
 event jsonb;v_status text;v_reason text;control_state boolean;field text;
BEGIN
 IF p_admin IS NULL OR p_action IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>65536 OR p_action NOT IN('targets','context','record_target','list_due','claim','mark','consume','resolve_intent','verify','finish','observe') THEN RETURN NULL;END IF;
 FOREACH field IN ARRAY ARRAY['scheduledAtMs','limit','maxLatenessMs','ruleVersion','beforeBid','proposedBid','windowStartsAtMs','windowEndsAtMs','windowMaxBid','observedAtMs','spendWon','spendObservedAtMs','expectedSlotMs','expectedBid','desiredBid','newBid'] LOOP
  IF p ? field AND (jsonb_typeof(p->field) IS DISTINCT FROM 'number' OR p->>field !~ '^(0|[1-9][0-9]{0,15})$' OR (p->>field)::numeric>9007199254740991) THEN RETURN NULL;END IF;
 END LOOP;
 FOREACH field IN ARRAY ARRAY['ruleId','slotId','attemptId'] LOOP
  IF p ? field AND (jsonb_typeof(p->field) IS DISTINCT FROM 'string' OR p->>field !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') THEN RETURN NULL;END IF;
 END LOOP;
 FOREACH field IN ARRAY ARRAY['customerId','targetId','groupId','productId','campaignId','status','reason'] LOOP
  IF p ? field AND (jsonb_typeof(p->field) IS DISTINCT FROM 'string' OR length(p->>field) NOT BETWEEN 1 AND 200) THEN RETURN NULL;END IF;
 END LOOP;
 IF p_action='observe' THEN
  IF p-ARRAY['event']<>'{}'::jsonb OR jsonb_typeof(p->'event') IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;event:=p->'event';
  IF event->>'event' IS NULL OR event->>'event' NOT IN('host_attention','host_ticks_missed','host_tick','tick_missed','tick_started','tick_finished') THEN RETURN NULL;END IF;
  INSERT INTO kitsnode_autobid_execution.observations(event) VALUES(event);RETURN '{"ok":true}';
 END IF;
 IF p_action IN('targets','list_due') THEN
  IF NOT(p ?& ARRAY['scheduledAtMs','cursor','limit','maxLatenessMs']) OR p-ARRAY['scheduledAtMs','cursor','limit','maxLatenessMs']<>'{}'::jsonb OR jsonb_typeof(p->'scheduledAtMs') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'limit') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'maxLatenessMs') IS DISTINCT FROM 'number' THEN RETURN NULL;END IF;
  slot:=(p->>'scheduledAtMs')::bigint;late:=(p->>'maxLatenessMs')::bigint;now_ms:=floor(extract(epoch FROM clock_timestamp())*1000);
  IF slot<0 OR slot%600000<>0 OR late NOT BETWEEN 1 AND 599999 OR (p->>'limit')::integer NOT BETWEEN 1 AND 100 THEN RETURN NULL;END IF;
  IF slot<>(now_ms/600000)*600000 OR now_ms<slot OR now_ms-slot>=late THEN RETURN jsonb_build_object('slotMs',slot,'items',items,'nextCursor',NULL);END IF;
  IF NOT EXISTS(SELECT FROM kitsnode_autobid_execution.gate WHERE singleton AND enabled) THEN RETURN jsonb_build_object('slotMs',slot,'items',items,'nextCursor',NULL);END IF;
  FOR item IN SELECT id,rule_version FROM kitsnode_autobid_execution.rules r0 WHERE running AND (p_action<>'list_due' OR EXISTS(SELECT 1 FROM kitsnode_autobid_admin.product_targets t0 WHERE t0.connection_id=r0.connection_id AND t0.product_id=r0.product_id AND t0.verified_until>clock_timestamp() AND floor(extract(epoch FROM t0.verified_at)*1000)>=slot)) AND ((p->>'cursor') IS NULL OR id>(p->>'cursor')::uuid) ORDER BY id LIMIT (p->>'limit')::integer LOOP
   rows_count:=rows_count+1;last_id:=item.id;
   IF p_action='list_due' THEN items:=items||jsonb_build_array(jsonb_build_object('ruleId',item.id,'ruleVersion',item.rule_version));
   ELSE x:=kitsnode_autobid_admin.worker_rule(p_admin,item.id,false,NULL);IF (x->>'valid')::boolean IS TRUE THEN items:=items||jsonb_build_array(x->'binding');END IF;END IF;
  END LOOP;
  RETURN jsonb_build_object('slotMs',slot,'items',items,'nextCursor',CASE WHEN rows_count=(p->>'limit')::integer THEN last_id ELSE NULL END);
 END IF;
 IF p_action='consume' THEN
  IF NOT(p ?& ARRAY['attemptId','customerId','targetId','groupId','expectedBid','desiredBid','maxLatenessMs']) OR p-ARRAY['attemptId','customerId','targetId','groupId','expectedBid','desiredBid','maxLatenessMs']<>'{}'::jsonb THEN RETURN NULL;END IF;
  SELECT rule_id INTO reference FROM kitsnode_autobid_execution.attempts WHERE id=(p->>'attemptId')::uuid;IF NOT FOUND THEN RETURN NULL;END IF;
 ELSE reference:=(p->>'ruleId')::uuid;END IF;
 IF reference IS NULL THEN RETURN NULL;END IF;
 x:=kitsnode_autobid_admin.worker_rule(p_admin,reference,p_action NOT IN('context','record_target','finish'),CASE WHEN p_action='claim' THEN (p->>'expectedSlotMs')::bigint ELSE NULL END);
 IF x IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO r FROM jsonb_populate_record(NULL::kitsnode_autobid_execution.rules,x->'rule');SELECT * INTO c FROM jsonb_populate_record(NULL::kitsnode_autobid_admin.connections,x->'connection');
 now_ms:=(x->>'ms')::bigint;slot:=(x->>'slot')::bigint;today:=(x->>'day')::date;w:=x->'window';
 IF p_action IN('claim','mark','consume','resolve_intent','verify') AND (NOT(p ? 'maxLatenessMs') OR (p->>'maxLatenessMs')::bigint NOT BETWEEN 1 AND 599999 OR now_ms-slot>=(p->>'maxLatenessMs')::bigint) THEN RETURN NULL;END IF;
 IF p_action='context' THEN
  IF p-ARRAY['ruleId']<>'{}'::jsonb OR (x->>'valid')::boolean IS DISTINCT FROM true THEN RETURN NULL;END IF;RETURN x->'binding';
 END IF;
 IF p_action='record_target' THEN
  IF NOT(p ?& ARRAY['ruleId','binding','observedAtMs']) OR p-ARRAY['ruleId','binding','observedAtMs','spendWon','spendObservedAtMs']<>'{}'::jsonb OR p->'binding' IS DISTINCT FROM x->'binding' OR (x->>'valid')::boolean IS DISTINCT FROM true OR jsonb_typeof(p->'observedAtMs') IS DISTINCT FROM 'number' OR (p->>'observedAtMs')::bigint>now_ms OR now_ms-(p->>'observedAtMs')::bigint NOT BETWEEN 0 AND 30000 OR (p->>'observedAtMs')::bigint<slot THEN RETURN NULL;END IF;
  SELECT * INTO proof FROM jsonb_populate_record(NULL::kitsnode_autobid_admin.product_targets,x->'target');
  UPDATE kitsnode_autobid_admin.product_targets SET verified_at=to_timestamp((p->>'observedAtMs')::bigint/1000.0),verified_until=least(to_timestamp((p->>'observedAtMs')::bigint/1000.0)+interval '5 minutes',c.delegation_expires_at) WHERE connection_id=c.id AND product_id=r.product_id AND active AND connection_generation=c.connection_generation AND delegation_generation=c.delegation_generation AND campaign_id=r.campaign_id AND group_id=r.group_id;GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>1 THEN RETURN NULL;END IF;
  IF p ? 'spendWon' OR p ? 'spendObservedAtMs' THEN
   IF jsonb_typeof(p->'spendWon') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'spendObservedAtMs') IS DISTINCT FROM 'number' OR (p->>'spendWon')::numeric NOT BETWEEN 0 AND 9007199254740991 OR (p->>'spendWon')::numeric<>trunc((p->>'spendWon')::numeric) OR (p->>'spendObservedAtMs')::bigint>now_ms OR now_ms-(p->>'spendObservedAtMs')::bigint NOT BETWEEN 0 AND 30000 OR (to_timestamp((p->>'spendObservedAtMs')::bigint/1000.0) AT TIME ZONE 'Asia/Seoul')::date<>today THEN RAISE EXCEPTION 'invalid_worker_spend';END IF;
   INSERT INTO kitsnode_autobid_execution.reported_daily_spend(connection_id,product_id,owner_id,customer_id,ad_account_id,connection_revision,connection_generation,delegation_generation,registry_version,campaign_id,group_id,day_kst,spend_won,observed_at_ms)
    VALUES(c.id,r.product_id,c.owner_id,c.customer_id,c.ad_account_id,c.revision,c.connection_generation,c.delegation_generation,r.admin_registry_version,r.campaign_id,r.group_id,today,(p->>'spendWon')::bigint,(p->>'spendObservedAtMs')::bigint)
    ON CONFLICT(connection_id,product_id) DO UPDATE SET owner_id=excluded.owner_id,customer_id=excluded.customer_id,ad_account_id=excluded.ad_account_id,connection_revision=excluded.connection_revision,connection_generation=excluded.connection_generation,delegation_generation=excluded.delegation_generation,registry_version=excluded.registry_version,campaign_id=excluded.campaign_id,group_id=excluded.group_id,day_kst=excluded.day_kst,spend_won=excluded.spend_won,observed_at_ms=excluded.observed_at_ms
    WHERE excluded.observed_at_ms>=kitsnode_autobid_execution.reported_daily_spend.observed_at_ms OR kitsnode_autobid_execution.reported_daily_spend.owner_id IS DISTINCT FROM excluded.owner_id OR kitsnode_autobid_execution.reported_daily_spend.connection_revision<>excluded.connection_revision OR kitsnode_autobid_execution.reported_daily_spend.connection_generation<>excluded.connection_generation OR kitsnode_autobid_execution.reported_daily_spend.delegation_generation<>excluded.delegation_generation;
   IF r.daily_budget_won=0 OR (p->>'spendWon')::bigint>=r.daily_budget_won THEN
    UPDATE kitsnode_autobid_execution.rules SET running=false,control_version=control_version+1,stop_reason='daily_budget_reached',stop_day=today,updated_at=clock_timestamp() WHERE id=r.id AND running RETURNING control_version INTO stopped;
    IF stopped IS NOT NULL THEN INSERT INTO kitsnode_autobid_execution.warnings(rule_id,control_version,day_kst,reason) VALUES(r.id,stopped,today,'daily_budget_reached') ON CONFLICT DO NOTHING;END IF;
   END IF;
  END IF;
  now_ms:=floor(extract(epoch FROM clock_timestamp())*1000);
  IF now_ms-(p->>'observedAtMs')::bigint>30000 OR (now_ms/600000)*600000<>slot OR c.delegation_expires_at<=clock_timestamp() OR (x->>'approvalExpiresAtMs')::bigint<=now_ms THEN RAISE EXCEPTION 'worker_authority_expired';END IF;
  RETURN '{"ok":true}';
 END IF;
 IF p_action='claim' THEN
  IF NOT(p ?& ARRAY['ruleId','slotId','ruleVersion','expectedSlotMs','maxLatenessMs']) OR p-ARRAY['ruleId','slotId','ruleVersion','expectedSlotMs','maxLatenessMs']<>'{}'::jsonb OR (p->>'ruleVersion')::bigint<>r.rule_version OR (p->>'maxLatenessMs')::bigint NOT BETWEEN 1 AND 599999 OR now_ms-slot>=(p->>'maxLatenessMs')::bigint OR r.confirmed_bid<r.min_bid OR r.confirmed_bid>(w->>'maxBid')::integer THEN RETURN NULL;END IF;
  attempt:=gen_random_uuid();start_ms:=floor(extract(epoch FROM today::timestamp AT TIME ZONE 'Asia/Seoul')*1000)+(w->>'startMinute')::bigint*60000;end_ms:=floor(extract(epoch FROM today::timestamp AT TIME ZONE 'Asia/Seoul')*1000)+(w->>'endMinute')::bigint*60000;
  INSERT INTO kitsnode_autobid_execution.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,state,connection_id,campaign_id,group_id)
   VALUES(attempt,r.id,(p->>'slotId')::uuid,slot,r.rule_version,r.control_version,r.customer_id,r.product_id,r.connection_generation,r.delegation_generation,start_ms,end_ms,(w->>'maxBid')::integer,r.confirmed_bid,'claimed',c.id,r.campaign_id,r.group_id) ON CONFLICT DO NOTHING;GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>1 THEN RETURN NULL;END IF;
  IF kitsnode_autobid_admin.worker_rule(p_admin,r.id,true,slot) IS NULL THEN DELETE FROM kitsnode_autobid_execution.attempts WHERE id=attempt;RETURN NULL;END IF;
  RETURN jsonb_build_object('attemptId',attempt,'ruleId',r.id,'slotId',(p->>'slotId')::uuid,'ruleVersion',r.rule_version,'slotMs',slot,'connectionId',c.id,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'customerId',r.customer_id,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id,'confirmedBid',r.confirmed_bid,'minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'windowMaxBid',(w->>'maxBid')::integer,'windows',r.windows,'windowStartsAtMs',start_ms,'windowEndsAtMs',end_ms,'singleWriterAgreement',true);
 END IF;
 IF p_action='verify' THEN
  IF p-ARRAY['ruleId','claim','maxLatenessMs']<>'{}'::jsonb OR jsonb_typeof(p->'claim') IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
  y:=p->'claim';RETURN to_jsonb(y->>'ruleId'=r.id::text AND y->'ruleVersion'=to_jsonb(r.rule_version) AND y->>'customerId'=r.customer_id AND y->>'campaignId'=r.campaign_id AND y->>'groupId'=r.group_id AND y->>'productId'=r.product_id AND y->>'connectionId'=c.id::text AND y->>'connectionGeneration'=r.connection_generation::text AND y->>'delegationGeneration'=r.delegation_generation::text AND (y->>'slotMs')::bigint=slot);
 END IF;
 SELECT * INTO a FROM kitsnode_autobid_execution.attempts WHERE id=(p->>'attemptId')::uuid AND rule_id=r.id FOR UPDATE;IF NOT FOUND THEN RETURN NULL;END IF;
 x:=kitsnode_autobid_admin.worker_rule(p_admin,r.id,p_action<>'finish',CASE WHEN p_action='finish' THEN NULL ELSE a.slot_ms END);IF x IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO r FROM jsonb_populate_record(NULL::kitsnode_autobid_execution.rules,x->'rule');SELECT * INTO c FROM jsonb_populate_record(NULL::kitsnode_autobid_admin.connections,x->'connection');
 now_ms:=(x->>'ms')::bigint;slot:=(x->>'slot')::bigint;w:=x->'window';
 IF p_action<>'finish' AND now_ms-slot>=(p->>'maxLatenessMs')::bigint THEN RETURN NULL;END IF;
 IF p_action='finish' THEN
  IF NOT(p ?& ARRAY['ruleId','attemptId','slotId','ruleVersion','status','reason']) OR p-ARRAY['ruleId','attemptId','slotId','ruleVersion','status','reason']<>'{}'::jsonb OR a.slot_id::text IS DISTINCT FROM p->>'slotId' OR a.rule_version IS DISTINCT FROM (p->>'ruleVersion')::bigint THEN RETURN NULL;END IF;
  v_status:=p->>'status';v_reason:=p->>'reason';
  IF NOT((v_status='applied' AND v_reason='verified_observation') OR(v_status='unchanged' AND v_reason='within_target') OR(v_status='paused' AND v_reason='external_change_detected') OR(v_status='unconfirmed' AND v_reason IN('authority_changed_after_intent','write_unconfirmed','verification_mismatch','verification_unavailable')) OR(v_status='blocked' AND v_reason IN('claim_invalid','current_outside_bounds','authority_unverified','state_unverified','proposal_invalid','estimate_basis_unverified','control_changed','read_or_plan_unavailable'))) THEN RETURN NULL;END IF;
  IF (v_status='applied' AND a.state<>'consumed') OR(v_status='unconfirmed' AND a.state NOT IN('sending','consumed')) OR(v_status NOT IN('applied','unconfirmed') AND a.state<>'claimed') THEN RETURN NULL;END IF;
  IF v_status='applied' AND ((x->>'valid')::boolean IS DISTINCT FROM true OR r.rule_version<>a.rule_version OR r.control_version<>a.control_version OR c.connection_generation<>a.connection_generation OR c.delegation_generation<>a.delegation_generation OR (x->'target'->>'verified_until')::timestamptz<=clock_timestamp()) THEN v_status:='unconfirmed';v_reason:='target_or_rule_changed_after_send';END IF;
  UPDATE kitsnode_autobid_execution.attempts SET state=v_status,reason=v_reason,finished_at=clock_timestamp(),attempt_version=attempt_version+1 WHERE id=a.id;
  IF v_status='applied' THEN UPDATE kitsnode_autobid_execution.rules SET confirmed_bid=a.proposed_bid WHERE id=r.id;END IF;
  IF v_status IN('paused','unconfirmed') THEN UPDATE kitsnode_autobid_execution.rules SET running=false,control_version=control_version+CASE WHEN running THEN 1 ELSE 0 END,stop_reason=v_reason WHERE id=r.id;END IF;
  SELECT running INTO control_state FROM kitsnode_autobid_execution.rules WHERE id=r.id;RETURN jsonb_build_object('recorded',true,'status',v_status,'reason',v_reason,'controlState',CASE WHEN control_state THEN 'running' ELSE 'stopped' END);
 END IF;
 IF a.rule_version<>r.rule_version OR a.control_version<>r.control_version OR a.customer_id<>r.customer_id OR a.product_id<>r.product_id OR a.connection_generation<>r.connection_generation OR a.delegation_generation<>r.delegation_generation OR a.slot_ms<>slot OR a.window_max_bid<>(w->>'maxBid')::integer THEN RETURN NULL;END IF;
 IF p_action='mark' THEN
  IF NOT(p ?& ARRAY['ruleId','attemptId','slotId','ruleVersion','beforeBid','proposedBid','windowStartsAtMs','windowEndsAtMs','windowMaxBid','maxLatenessMs']) OR p-ARRAY['ruleId','attemptId','slotId','ruleVersion','beforeBid','proposedBid','windowStartsAtMs','windowEndsAtMs','windowMaxBid','maxLatenessMs']<>'{}'::jsonb OR a.state<>'claimed' OR a.slot_id::text IS DISTINCT FROM p->>'slotId' OR a.rule_version IS DISTINCT FROM (p->>'ruleVersion')::bigint OR (p->>'beforeBid')::integer<>a.before_bid OR a.before_bid<>r.confirmed_bid OR (p->>'proposedBid')::integer NOT BETWEEN r.min_bid AND (w->>'maxBid')::integer OR (p->>'proposedBid')::integer%10<>0 OR abs((p->>'proposedBid')::integer-a.before_bid)>r.max_change OR (p->>'proposedBid')::integer=a.before_bid OR (p->>'windowStartsAtMs')::bigint<>a.window_start_ms OR (p->>'windowEndsAtMs')::bigint<>a.window_end_ms OR (p->>'windowMaxBid')::integer<>a.window_max_bid THEN RETURN NULL;END IF;
  UPDATE kitsnode_autobid_execution.attempts SET state='sending',proposed_bid=(p->>'proposedBid')::integer,attempt_version=attempt_version+1 WHERE id=a.id;RETURN 'true';
 ELSIF p_action='consume' THEN
  IF a.state<>'sending' OR p->>'customerId' IS DISTINCT FROM a.customer_id OR p->>'targetId' IS DISTINCT FROM a.product_id OR p->>'groupId' IS DISTINCT FROM r.group_id OR (p->>'expectedBid')::integer IS DISTINCT FROM a.before_bid OR (p->>'desiredBid')::integer IS DISTINCT FROM a.proposed_bid THEN RETURN NULL;END IF;
  UPDATE kitsnode_autobid_execution.attempts SET state='consumed',attempt_version=attempt_version+1 WHERE id=a.id;RETURN 'true';
 ELSIF p_action='resolve_intent' THEN
  IF NOT(p ?& ARRAY['ruleId','attemptId','customerId','productId','groupId','campaignId','expectedBid','newBid','maxLatenessMs']) OR p-ARRAY['ruleId','attemptId','customerId','productId','groupId','campaignId','expectedBid','newBid','maxLatenessMs']<>'{}'::jsonb OR a.state<>'sending' OR p->>'customerId' IS DISTINCT FROM a.customer_id OR p->>'productId' IS DISTINCT FROM a.product_id OR p->>'groupId' IS DISTINCT FROM r.group_id OR p->>'campaignId' IS DISTINCT FROM r.campaign_id OR (p->>'expectedBid')::integer IS DISTINCT FROM a.before_bid OR (p->>'newBid')::integer IS DISTINCT FROM a.proposed_bid THEN RETURN NULL;END IF;RETURN (x->'binding')||jsonb_build_object('dispatchDeadlineMs',least(a.slot_ms+(p->>'maxLatenessMs')::bigint,a.window_end_ms));
 END IF;RETURN NULL;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR check_violation THEN RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.worker_action(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.worker_action(uuid,text,jsonb) TO kitsnode_autobid_execution_worker;
