-- Only the trusted execution-worker RPC may attest that its PUT transport was
-- never invoked. This does not settle any legacy unconfirmed remote request.
DO $patch$
DECLARE definition text; original text; anchor text; replacement text;
BEGIN
 SELECT pg_get_functiondef('kitsnode_autobid_admin.worker_action(uuid,text,jsonb)'::regprocedure) INTO definition;
 IF position('no_dispatch_receipt_v1' IN definition)>0 THEN RETURN;END IF;
 original:=definition;
 anchor:='''verify'',''finish'',''observe''';
 IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'worker_action_baseline_mismatch';END IF;
 definition:=replace(definition,anchor,'''verify'',''finish'',''attest_no_dispatch'',''observe''');
 anchor:='p_action NOT IN(''context'',''record_target'',''finish'')';
 IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'worker_action_baseline_mismatch';END IF;
 definition:=replace(definition,anchor,'p_action NOT IN(''context'',''record_target'',''finish'',''attest_no_dispatch'')');
 definition:=replace(definition,'p_action<>''finish''','p_action NOT IN(''finish'',''attest_no_dispatch'')');
 definition:=replace(definition,'CASE WHEN p_action=''finish'' THEN','CASE WHEN p_action IN(''finish'',''attest_no_dispatch'') THEN');
 anchor:=' IF p_action=''finish'' THEN';
 IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'worker_action_baseline_mismatch';END IF;
 replacement:=$branch$
 -- no_dispatch_receipt_v1: a runtime abort fences all late continuations before
 -- this trusted-worker-only call. Never accepts an unconfirmed legacy attempt.
 IF p_action='attest_no_dispatch' THEN
  IF NOT(p ?& ARRAY['ruleId','attemptId','reason']) OR p-ARRAY['ruleId','attemptId','reason']<>'{}'::jsonb
   OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string'
   OR p->>'reason' NOT IN('pre_dispatch_unavailable','pre_dispatch_mode_changed','pre_dispatch_expired','pre_dispatch_read_unavailable','pre_dispatch_intent_unverified')
   OR a.state NOT IN('sending','consumed') THEN RETURN NULL;END IF;
  INSERT INTO kitsnode_autobid_execution.observations(event) VALUES(jsonb_build_object('event','write_not_dispatched','attemptId',a.id,'ruleId',r.id,'stage',p->>'reason'));
  UPDATE kitsnode_autobid_execution.attempts SET state='blocked',reason='write_not_dispatched',finished_at=clock_timestamp(),attempt_version=attempt_version+1 WHERE id=a.id;
  RETURN 'true'::jsonb;
 END IF;
 IF p_action='finish' AND p->>'status'='blocked' AND p->>'reason'='write_not_dispatched' THEN
  IF p-ARRAY['ruleId','attemptId','slotId','ruleVersion','status','reason']<>'{}'::jsonb
   OR NOT(p ?& ARRAY['ruleId','attemptId','slotId','ruleVersion','status','reason'])
   OR a.slot_id::text IS DISTINCT FROM p->>'slotId' OR a.rule_version IS DISTINCT FROM (p->>'ruleVersion')::bigint
   OR a.state<>'blocked' OR a.reason IS DISTINCT FROM 'write_not_dispatched'
   OR NOT EXISTS(SELECT FROM kitsnode_autobid_execution.observations o WHERE o.event->>'event'='write_not_dispatched' AND o.event->>'attemptId'=a.id::text AND o.event->>'ruleId'=r.id::text) THEN RETURN NULL;END IF;
  RETURN jsonb_build_object('recorded',true,'status','blocked','reason','write_not_dispatched','controlState',CASE WHEN r.running THEN 'running' ELSE 'stopped' END);
 END IF;
 IF p_action='finish' THEN$branch$;
 definition:=replace(definition,anchor,replacement);
 IF definition=original THEN RAISE EXCEPTION 'worker_action_patch_empty';END IF;
 EXECUTE definition;
END
$patch$;
