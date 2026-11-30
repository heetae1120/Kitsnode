-- REVIEW ONLY. Mock-only QP1000C ceiling + 24-hour automatic expiry.
-- Does not enable mock execution, change any timetable, or deploy a bid writer.
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM kits_autobid_schedule_private.mock_control WHERE id AND enabled=false FOR UPDATE) THEN RAISE EXCEPTION 'mock_must_be_stopped'; END IF;
 IF EXISTS(SELECT 1 FROM kits_autobid_schedule_private.mock_claim WHERE state='claimed') THEN RAISE EXCEPTION 'mock_claim_in_flight'; END IF;
END $$;
ALTER TABLE kits_autobid_schedule_private.mock_control ADD COLUMN mock_deadline_at timestamptz DEFAULT NULL;

CREATE OR REPLACE FUNCTION kits_autobid_schedule_private.mock_window(p_scope uuid,p_revision bigint,p_tick bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ctl kits_autobid_schedule_private.mock_control%rowtype; s kits_autobid_schedule_private.scope%rowtype; c kitsnode_ads_private.connections%rowtype; owner uuid; n bigint; local_time timestamp; weekday integer; minute integer; w jsonb;
BEGIN
 IF p_scope IS NULL OR p_revision IS NULL OR p_tick IS NULL OR p_tick<0 OR p_tick%60000<>0 THEN RETURN NULL; END IF;
 SELECT * INTO ctl FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE;
 IF NOT FOUND OR NOT ctl.enabled OR (ctl.mock_deadline_at IS NOT NULL AND ctl.mock_deadline_at<=clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT owner_id INTO owner FROM kits_autobid_schedule_private.scope WHERE id=p_scope;
 IF owner IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(owner::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=owner) THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.users WHERE id=owner AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_autobid_schedule_private.scope WHERE id=p_scope) AND user_id=owner FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=owner FOR UPDATE;
 IF NOT FOUND OR NOT s.active OR s.revision<>p_revision OR s.max_bid>(CASE WHEN s.id='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'::uuid THEN 5000 ELSE 1000 END) OR s.max_bid<50 OR c.id<>s.connection_id OR c.user_id<>s.owner_id OR c.status<>'read_connected' OR c.customer_id IS DISTINCT FROM s.customer_id OR c.revision IS DISTINCT FROM s.connection_revision OR jsonb_typeof(s.windows) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF ctl.mock_deadline_at IS NOT NULL AND ctl.mock_deadline_at<=clock_timestamp() THEN RETURN NULL; END IF;
 n:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF n<p_tick OR n>=p_tick+60000 THEN RETURN NULL; END IF;
 local_time:=to_timestamp(n/1000.0) AT TIME ZONE 'Asia/Seoul'; weekday:=extract(isodow FROM local_time)::integer-1; minute:=extract(hour FROM local_time)::integer*60+extract(minute FROM local_time)::integer;
 IF (SELECT count(*) FROM jsonb_array_elements(s.windows) x WHERE (x->>'day')::int=weekday AND (x->>'startMinute')::int<=minute AND minute<(x->>'endMinute')::int)<>1 THEN RETURN NULL; END IF;
 SELECT x INTO w FROM jsonb_array_elements(s.windows) x WHERE (x->>'day')::int=weekday AND (x->>'startMinute')::int<=minute AND minute<(x->>'endMinute')::int;
 IF (w->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (w->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (w->>'maxBid')::int NOT BETWEEN 50 AND least(s.max_bid, CASE WHEN s.id='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'::uuid THEN 5000 ELSE 1000 END) OR (w->>'maxBid')::int%10<>0 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('window',w,'generation',ctl.generation);
EXCEPTION WHEN lock_not_available OR invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.kits_formal_mock_claim(p_claim uuid,p_scope uuid,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tick bigint:=floor(extract(epoch FROM clock_timestamp())*1000/60000)::bigint*60000; w jsonb;
BEGIN
 IF p_claim IS NULL THEN RETURN NULL; END IF;
 w:=kits_autobid_schedule_private.mock_window(p_scope,p_revision,tick); IF w IS NULL THEN RETURN NULL; END IF;
 UPDATE kits_autobid_schedule_private.mock_claim SET state='expired' WHERE scope_id=p_scope AND state='claimed' AND tick_ms<tick;
 IF kits_autobid_schedule_private.mock_window(p_scope,p_revision,tick) IS DISTINCT FROM w THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM kits_autobid_schedule_private.mock_claim WHERE scope_id=p_scope AND state='claimed') THEN RETURN NULL; END IF;
 INSERT INTO kits_autobid_schedule_private.mock_claim(id,scope_id,revision,tick_ms,generation,window_value,state) VALUES(p_claim,p_scope,p_revision,tick,(w->>'generation')::bigint,w->'window','claimed') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF kits_autobid_schedule_private.mock_window(p_scope,p_revision,tick) IS DISTINCT FROM w THEN
  UPDATE kits_autobid_schedule_private.mock_claim SET state='expired' WHERE id=p_claim AND state='claimed';
  RETURN NULL;
 END IF;
 RETURN jsonb_build_object('claimId',p_claim,'tickMs',tick);
END $$;

CREATE OR REPLACE FUNCTION public.kits_formal_mock_load(p_claim uuid,p_scope uuid,p_revision bigint,p_tick bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w jsonb; cl kits_autobid_schedule_private.mock_claim%rowtype; s kits_autobid_schedule_private.scope%rowtype;
BEGIN
 w:=kits_autobid_schedule_private.mock_window(p_scope,p_revision,p_tick); IF w IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO cl FROM kits_autobid_schedule_private.mock_claim WHERE id=p_claim AND scope_id=p_scope AND revision=p_revision AND tick_ms=p_tick AND state='claimed' FOR UPDATE;
 IF NOT FOUND OR cl.generation<>(w->>'generation')::bigint OR cl.window_value IS DISTINCT FROM w->'window' THEN RETURN NULL; END IF;
 IF kits_autobid_schedule_private.mock_window(p_scope,p_revision,p_tick) IS DISTINCT FROM w THEN RETURN NULL; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope;
 RETURN jsonb_build_object('id',s.id,'ownerId',s.owner_id,'connectionId',s.connection_id,'customerId',s.customer_id,'connectionRevision',s.connection_revision,'version',s.revision,'mode','shadow','targetType','product','campaignId',s.campaign_id,'groupId',s.group_id,'targetId',s.product_id,'strategy','rank','minBid',50,'maxBid',(cl.window_value->>'maxBid')::int,'maxChange',10,'pcPosition',(cl.window_value->>'pcRank')::int,'mobilePosition',(cl.window_value->>'mobileRank')::int);
END $$;

CREATE OR REPLACE FUNCTION public.kits_formal_mock_append(p_claim uuid,p_scope uuid,p_revision bigint,p_tick bigint,p_result jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w jsonb; cl kits_autobid_schedule_private.mock_claim%rowtype; old_bid int; new_bid int;
BEGIN
 w:=kits_autobid_schedule_private.mock_window(p_scope,p_revision,p_tick); IF w IS NULL THEN RETURN false; END IF;
 SELECT * INTO cl FROM kits_autobid_schedule_private.mock_claim WHERE id=p_claim AND scope_id=p_scope AND revision=p_revision AND tick_ms=p_tick AND state='claimed' FOR UPDATE;
 IF NOT FOUND OR cl.generation<>(w->>'generation')::bigint OR cl.window_value IS DISTINCT FROM w->'window' THEN RETURN false; END IF;
 IF kits_autobid_schedule_private.mock_window(p_scope,p_revision,p_tick) IS DISTINCT FROM w THEN RETURN false; END IF;
 IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR p_result-ARRAY['status','execution','currentBid','proposedBid','blockers']<>'{}'::jsonb OR NOT(p_result ?& ARRAY['status','execution','currentBid','proposedBid','blockers']) OR p_result->>'status' IS DISTINCT FROM 'shadow_only' OR p_result->>'execution' IS DISTINCT FROM 'disabled' OR jsonb_typeof(p_result->'blockers') IS DISTINCT FROM 'array' OR jsonb_array_length(p_result->'blockers')>16 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_result->'blockers') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'string' OR x#>>'{}' NOT IN ('invalid_rule','clock_unavailable','rank_estimate_unavailable','rank_target_above_cap','current_outside_bounds','source_unavailable','atomic_update_unavailable','write_permission_unverified','campaign_status_unverified','provider_strategy_unverified','snapshot_invalid','snapshot_stale','desired_bid_invalid','target_changed_during_read','adgroup_inactive','adgroup_lock_unverified','target_inactive','product_lock_unverified','individual_bid_conversion_required','current_bid_unavailable')) THEN RETURN false; END IF;
 IF p_result->'currentBid'<>'null'::jsonb THEN IF jsonb_typeof(p_result->'currentBid') IS DISTINCT FROM 'number' OR p_result->>'currentBid' !~ '^[0-9]{1,4}$' THEN RETURN false; END IF; old_bid:=(p_result->>'currentBid')::int; IF old_bid NOT BETWEEN 50 AND (CASE WHEN p_scope='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'::uuid THEN 5000 ELSE 1000 END) OR old_bid%10<>0 THEN RETURN false; END IF; END IF;
 IF p_result->'proposedBid'<>'null'::jsonb THEN
  IF old_bid IS NULL OR jsonb_typeof(p_result->'proposedBid') IS DISTINCT FROM 'number' OR p_result->>'proposedBid' !~ '^[0-9]{1,4}$' THEN RETURN false; END IF;
  new_bid:=(p_result->>'proposedBid')::int;
  IF new_bid NOT BETWEEN 50 AND (cl.window_value->>'maxBid')::int OR new_bid%10<>0 OR abs(new_bid-old_bid)>10 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_result->'blockers') x WHERE x NOT IN ('atomic_update_unavailable','write_permission_unverified','campaign_status_unverified','provider_strategy_unverified')) THEN RETURN false; END IF;
 END IF;
 UPDATE kits_autobid_schedule_private.mock_claim SET state='recorded',result=p_result WHERE id=p_claim;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.kits_formal_mock_discovery_diagnostic(p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ctl kits_autobid_schedule_private.mock_control%rowtype; s kits_autobid_schedule_private.scope%rowtype; c kitsnode_ads_private.connections%rowtype; owner uuid; n bigint; local_time timestamp; weekday integer; minute integer; window_count integer;
BEGIN
 IF p_scope IS NULL THEN RETURN jsonb_build_object('state','blocked'); END IF;
 SELECT * INTO ctl FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF NOT ctl.enabled OR (ctl.mock_deadline_at IS NOT NULL AND ctl.mock_deadline_at<=clock_timestamp()) THEN RETURN jsonb_build_object('state','stopped'); END IF;
 SELECT owner_id INTO owner FROM kits_autobid_schedule_private.scope WHERE id=p_scope;
 IF owner IS NULL OR NOT pg_try_advisory_xact_lock(hashtextextended(owner::text,0)) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=owner) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 PERFORM 1 FROM auth.users WHERE id=owner AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','blocked'); END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_autobid_schedule_private.scope WHERE id=p_scope) AND user_id=owner FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','blocked'); END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=owner FOR UPDATE NOWAIT;
 IF NOT FOUND OR NOT s.active OR s.max_bid>(CASE WHEN s.id='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'::uuid THEN 5000 ELSE 1000 END) OR s.max_bid<50 OR c.id<>s.connection_id OR c.user_id<>s.owner_id OR c.status<>'read_connected' OR c.customer_id IS DISTINCT FROM s.customer_id OR c.revision IS DISTINCT FROM s.connection_revision OR jsonb_typeof(s.windows) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF ctl.mock_deadline_at IS NOT NULL AND ctl.mock_deadline_at<=clock_timestamp() THEN RETURN jsonb_build_object('state','stopped'); END IF;
 IF jsonb_array_length(s.windows)>42 OR EXISTS(SELECT 1 FROM jsonb_array_elements(s.windows) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb OR NOT(x ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) OR EXISTS(SELECT 1 FROM jsonb_each(x) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'number' OR (e.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s.windows) x WHERE (x->>'day')::int NOT BETWEEN 0 AND 6 OR (x->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (x->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (x->>'startMinute')::int >= (x->>'endMinute')::int OR (x->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (x->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (x->>'maxBid')::int NOT BETWEEN 50 AND least(s.max_bid,CASE WHEN s.id='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'::uuid THEN 5000 ELSE 1000 END) OR (x->>'maxBid')::int % 10<>0) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s.windows) WITH ORDINALITY x(a,i) CROSS JOIN jsonb_array_elements(s.windows) WITH ORDINALITY y(b,j) WHERE x.i<y.j AND x.a->>'day'=y.b->>'day' AND (x.a->>'startMinute')::int<(y.b->>'endMinute')::int AND (y.b->>'startMinute')::int<(x.a->>'endMinute')::int) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 n:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;local_time:=to_timestamp(n/1000.0) AT TIME ZONE 'Asia/Seoul';weekday:=extract(isodow FROM local_time)::integer-1;minute:=extract(hour FROM local_time)::integer*60+extract(minute FROM local_time)::integer;
 SELECT count(*) INTO window_count FROM jsonb_array_elements(s.windows) x WHERE (x->>'day')::int=weekday AND (x->>'startMinute')::int<=minute AND minute<(x->>'endMinute')::int;
 IF window_count=0 THEN RETURN jsonb_build_object('state','outside_window'); END IF;
 IF window_count<>1 OR kits_autobid_schedule_private.mock_window(p_scope,s.revision,floor(n/60000.0)::bigint*60000) IS NULL THEN RETURN jsonb_build_object('state','blocked'); END IF;
 RETURN jsonb_build_object('state','ready','revision',s.revision);
EXCEPTION WHEN lock_not_available OR invalid_text_representation OR numeric_value_out_of_range OR data_exception THEN RETURN jsonb_build_object('state','blocked');
END $$;

CREATE OR REPLACE FUNCTION public.kits_formal_mock_control(p_actor uuid,p_session uuid,p_operators uuid[],p_enabled boolean,p_operation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE existing kits_autobid_schedule_private.mock_control_operation%rowtype; deadline timestamptz;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_operators IS NULL OR p_enabled IS NULL OR p_operation IS NULL THEN RETURN false; END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 -- Match the worker's global -> member order. Do not wait on the connection.
 SELECT mock_deadline_at INTO deadline FROM kits_autobid_schedule_private.mock_control WHERE id FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_actor) THEN RETURN false; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_actor AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO existing FROM kits_autobid_schedule_private.mock_control_operation WHERE id=p_operation;
 IF FOUND THEN RETURN existing.actor_id=p_actor AND existing.enabled=p_enabled; END IF;
 -- The observation gate is required for a tick. This is not an email sender.
 UPDATE kits_autobid_schedule_private.mock_observation_config SET enabled=true WHERE id;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE kits_autobid_schedule_private.mock_control SET enabled=p_enabled,generation=generation+1,mock_deadline_at=CASE WHEN p_enabled AND deadline IS NOT NULL AND deadline<=clock_timestamp() THEN NULL ELSE deadline END WHERE id;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO kits_autobid_schedule_private.mock_control_operation(id,actor_id,enabled) VALUES(p_operation,p_actor,p_enabled);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.kits_formal_mock_admin_status(p_actor uuid,p_session uuid,p_operators uuid[],p_stale_after_seconds integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE is_enabled boolean; deadline timestamptz; h jsonb;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_operators IS NULL OR p_stale_after_seconds IS NULL OR p_stale_after_seconds NOT BETWEEN 60 AND 86400 THEN RETURN NULL; END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 SELECT enabled,mock_deadline_at INTO is_enabled,deadline FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_actor) THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_actor AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 h:=public.kits_formal_mock_health(p_stale_after_seconds);
 RETURN jsonb_build_object('control',CASE WHEN is_enabled AND (deadline IS NULL OR deadline>clock_timestamp()) THEN 'enabled' ELSE 'stopped' END,'health',h);
END $$;
-- The special bounded start is separate from normal operator resume.
-- Its authorization is rechecked by the existing operator/session function.
CREATE FUNCTION public.kits_formal_mock_start_24h_test(p_actor uuid,p_session uuid,p_operators uuid[],p_operation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM kits_autobid_schedule_private.mock_control WHERE id AND NOT enabled AND mock_deadline_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.scope WHERE id='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'::uuid AND active AND max_bid BETWEEN 50 AND 5000;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT public.kits_formal_mock_control(p_actor,p_session,p_operators,true,p_operation) THEN RETURN false; END IF;
 UPDATE kits_autobid_schedule_private.mock_control SET mock_deadline_at=clock_timestamp()+interval '24 hours' WHERE id AND enabled;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_mock_start_24h_test(uuid,uuid,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_start_24h_test(uuid,uuid,uuid[],uuid) TO service_role;

-- Only an explicitly authenticated operator ends a bounded test. Normal
-- stop/resume before expiry never changes its deadline. A deliberate normal
-- resume after expiry ends the bounded run and resumes ordinary mock mode.
CREATE FUNCTION public.kits_formal_mock_end_24h_test(p_actor uuid,p_session uuid,p_operators uuid[],p_operation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT public.kits_formal_mock_control(p_actor,p_session,p_operators,false,p_operation) THEN RETURN false; END IF;
 UPDATE kits_autobid_schedule_private.mock_control SET mock_deadline_at=NULL WHERE id AND NOT enabled;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_mock_end_24h_test(uuid,uuid,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_end_24h_test(uuid,uuid,uuid[],uuid) TO service_role;

REVOKE ALL ON FUNCTION kits_autobid_schedule_private.mock_window(uuid,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.kits_formal_mock_claim(uuid,uuid,bigint), public.kits_formal_mock_load(uuid,uuid,bigint,bigint), public.kits_formal_mock_append(uuid,uuid,bigint,bigint,jsonb), public.kits_formal_mock_discovery_diagnostic(uuid), public.kits_formal_mock_control(uuid,uuid,uuid[],boolean,uuid), public.kits_formal_mock_admin_status(uuid,uuid,uuid[],integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_claim(uuid,uuid,bigint), public.kits_formal_mock_load(uuid,uuid,bigint,bigint), public.kits_formal_mock_append(uuid,uuid,bigint,bigint,jsonb), public.kits_formal_mock_discovery_diagnostic(uuid), public.kits_formal_mock_control(uuid,uuid,uuid[],boolean,uuid), public.kits_formal_mock_admin_status(uuid,uuid,uuid[],integer) TO service_role;
COMMIT;
