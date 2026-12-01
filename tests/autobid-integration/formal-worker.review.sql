-- ISOLATED REVIEW ONLY: no network, timers, credentials or bid writer.
-- This is not a production migration. Enablement is independently default OFF.
BEGIN;
DO $$ BEGIN
 IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
END $$;
CREATE TABLE kits_autobid_schedule_private.mock_control (id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false, generation bigint NOT NULL DEFAULT 0);
INSERT INTO kits_autobid_schedule_private.mock_control(id) VALUES(true);
CREATE TABLE kits_autobid_schedule_private.mock_control_operation (id uuid PRIMARY KEY, actor_id uuid NOT NULL, enabled boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE kits_autobid_schedule_private.mock_claim (
 id uuid PRIMARY KEY, scope_id uuid NOT NULL REFERENCES kits_autobid_schedule_private.scope(id),
 revision bigint NOT NULL, tick_ms bigint NOT NULL, generation bigint NOT NULL,
 window_value jsonb NOT NULL, state text NOT NULL CHECK(state IN ('claimed','recorded','expired')),
 result jsonb, UNIQUE(scope_id,tick_ms)
);
ALTER TABLE kits_autobid_schedule_private.mock_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_schedule_private.mock_control_operation ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_schedule_private.mock_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_schedule_private.mock_control,kits_autobid_schedule_private.mock_control_operation,kits_autobid_schedule_private.mock_claim FROM PUBLIC,anon,authenticated,service_role;

-- Lock order: global control, owner advisory, owner, connection NOWAIT, scope.
-- All callers recheck database time, scope revision, active owner and connection.
CREATE FUNCTION kits_autobid_schedule_private.mock_window(p_scope uuid,p_revision bigint,p_tick bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ctl kits_autobid_schedule_private.mock_control%rowtype; s kits_autobid_schedule_private.scope%rowtype; c kitsnode_ads_private.connections%rowtype; owner uuid; n bigint; local_time timestamp; weekday integer; minute integer; w jsonb;
BEGIN
 IF p_scope IS NULL OR p_revision IS NULL OR p_tick IS NULL OR p_tick<0 OR p_tick%60000<>0 THEN RETURN NULL; END IF;
 SELECT * INTO ctl FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE;
 IF NOT FOUND OR NOT ctl.enabled THEN RETURN NULL; END IF;
 SELECT owner_id INTO owner FROM kits_autobid_schedule_private.scope WHERE id=p_scope;
 IF owner IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(owner::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=owner) THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.users WHERE id=owner AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_autobid_schedule_private.scope WHERE id=p_scope) AND user_id=owner FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=owner FOR UPDATE;
 IF NOT FOUND OR NOT s.active OR s.revision<>p_revision OR s.max_bid>1000 OR s.max_bid<50 OR c.id<>s.connection_id OR c.user_id<>s.owner_id OR c.status<>'read_connected' OR c.customer_id IS DISTINCT FROM s.customer_id OR c.revision IS DISTINCT FROM s.connection_revision OR jsonb_typeof(s.windows) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 n:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF n<p_tick OR n>=p_tick+60000 THEN RETURN NULL; END IF;
 local_time:=to_timestamp(n/1000.0) AT TIME ZONE 'Asia/Seoul'; weekday:=extract(isodow FROM local_time)::integer-1; minute:=extract(hour FROM local_time)::integer*60+extract(minute FROM local_time)::integer;
 IF (SELECT count(*) FROM jsonb_array_elements(s.windows) x WHERE (x->>'day')::int=weekday AND (x->>'startMinute')::int<=minute AND minute<(x->>'endMinute')::int)<>1 THEN RETURN NULL; END IF;
 SELECT x INTO w FROM jsonb_array_elements(s.windows) x WHERE (x->>'day')::int=weekday AND (x->>'startMinute')::int<=minute AND minute<(x->>'endMinute')::int;
 IF (w->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (w->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (w->>'maxBid')::int NOT BETWEEN 50 AND least(s.max_bid,1000) OR (w->>'maxBid')::int%10<>0 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('window',w,'generation',ctl.generation);
EXCEPTION WHEN lock_not_available OR invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.mock_window(uuid,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;

-- Scope comes from trusted server configuration. The database clock decides
-- whether the saved timetable covers this minute; never accept a caller clock.
CREATE FUNCTION public.kits_formal_mock_discover(p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rev bigint; tick bigint:=floor(extract(epoch FROM clock_timestamp())*1000/60000)::bigint*60000;
BEGIN
 SELECT revision INTO rev FROM kits_autobid_schedule_private.scope WHERE id=p_scope;
 IF rev IS NULL OR kits_autobid_schedule_private.mock_window(p_scope,rev,tick) IS NULL THEN RETURN '[]'::jsonb; END IF;
 RETURN jsonb_build_array(jsonb_build_object('ruleId',p_scope,'ruleVersion',rev));
END $$;

CREATE FUNCTION public.kits_formal_mock_claim(p_claim uuid,p_scope uuid,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tick bigint:=floor(extract(epoch FROM clock_timestamp())*1000/60000)::bigint*60000; w jsonb;
BEGIN
 IF p_claim IS NULL THEN RETURN NULL; END IF;
 w:=kits_autobid_schedule_private.mock_window(p_scope,p_revision,tick); IF w IS NULL THEN RETURN NULL; END IF;
 UPDATE kits_autobid_schedule_private.mock_claim SET state='expired' WHERE scope_id=p_scope AND state='claimed' AND tick_ms<tick;
 IF EXISTS(SELECT 1 FROM kits_autobid_schedule_private.mock_claim WHERE scope_id=p_scope AND state='claimed') THEN RETURN NULL; END IF;
 INSERT INTO kits_autobid_schedule_private.mock_claim(id,scope_id,revision,tick_ms,generation,window_value,state) VALUES(p_claim,p_scope,p_revision,tick,(w->>'generation')::bigint,w->'window','claimed') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('claimId',p_claim,'tickMs',tick);
END $$;

CREATE FUNCTION public.kits_formal_mock_load(p_claim uuid,p_scope uuid,p_revision bigint,p_tick bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w jsonb; cl kits_autobid_schedule_private.mock_claim%rowtype; s kits_autobid_schedule_private.scope%rowtype;
BEGIN
 w:=kits_autobid_schedule_private.mock_window(p_scope,p_revision,p_tick); IF w IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO cl FROM kits_autobid_schedule_private.mock_claim WHERE id=p_claim AND scope_id=p_scope AND revision=p_revision AND tick_ms=p_tick AND state='claimed' FOR UPDATE;
 IF NOT FOUND OR cl.generation<>(w->>'generation')::bigint OR cl.window_value IS DISTINCT FROM w->'window' THEN RETURN NULL; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope;
 RETURN jsonb_build_object('id',s.id,'ownerId',s.owner_id,'connectionId',s.connection_id,'customerId',s.customer_id,'connectionRevision',s.connection_revision,'version',s.revision,'mode','shadow','targetType','product','campaignId',s.campaign_id,'groupId',s.group_id,'targetId',s.product_id,'strategy','rank','minBid',50,'maxBid',(cl.window_value->>'maxBid')::int,'maxChange',10,'pcPosition',(cl.window_value->>'pcRank')::int,'mobilePosition',(cl.window_value->>'mobileRank')::int);
END $$;

-- Stores only validated aggregate mock outcome, no account/product fields.
CREATE FUNCTION public.kits_formal_mock_append(p_claim uuid,p_scope uuid,p_revision bigint,p_tick bigint,p_result jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w jsonb; cl kits_autobid_schedule_private.mock_claim%rowtype; old_bid int; new_bid int;
BEGIN
 w:=kits_autobid_schedule_private.mock_window(p_scope,p_revision,p_tick); IF w IS NULL THEN RETURN false; END IF;
 SELECT * INTO cl FROM kits_autobid_schedule_private.mock_claim WHERE id=p_claim AND scope_id=p_scope AND revision=p_revision AND tick_ms=p_tick AND state='claimed' FOR UPDATE;
 IF NOT FOUND OR cl.generation<>(w->>'generation')::bigint OR cl.window_value IS DISTINCT FROM w->'window' THEN RETURN false; END IF;
 IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR p_result-ARRAY['status','execution','currentBid','proposedBid','blockers']<>'{}'::jsonb OR NOT(p_result ?& ARRAY['status','execution','currentBid','proposedBid','blockers']) OR p_result->>'status' IS DISTINCT FROM 'shadow_only' OR p_result->>'execution' IS DISTINCT FROM 'disabled' OR jsonb_typeof(p_result->'blockers') IS DISTINCT FROM 'array' OR jsonb_array_length(p_result->'blockers')>16 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_result->'blockers') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'string' OR x#>>'{}' NOT IN ('invalid_rule','clock_unavailable','rank_estimate_unavailable','rank_target_above_cap','current_outside_bounds','source_unavailable','atomic_update_unavailable','write_permission_unverified','campaign_status_unverified','provider_strategy_unverified','snapshot_invalid','snapshot_stale','desired_bid_invalid','target_changed_during_read','adgroup_inactive','adgroup_lock_unverified','target_inactive','product_lock_unverified','individual_bid_conversion_required','current_bid_unavailable')) THEN RETURN false; END IF;
 IF p_result->'currentBid'<>'null'::jsonb THEN IF jsonb_typeof(p_result->'currentBid') IS DISTINCT FROM 'number' OR p_result->>'currentBid' !~ '^[0-9]{1,4}$' THEN RETURN false; END IF; old_bid:=(p_result->>'currentBid')::int; IF old_bid NOT BETWEEN 50 AND 1000 OR old_bid%10<>0 THEN RETURN false; END IF; END IF;
 IF p_result->'proposedBid'<>'null'::jsonb THEN
  IF old_bid IS NULL OR jsonb_typeof(p_result->'proposedBid') IS DISTINCT FROM 'number' OR p_result->>'proposedBid' !~ '^[0-9]{1,4}$' THEN RETURN false; END IF;
  new_bid:=(p_result->>'proposedBid')::int;
  IF new_bid NOT BETWEEN 50 AND (cl.window_value->>'maxBid')::int OR new_bid%10<>0 OR abs(new_bid-old_bid)>10 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_result->'blockers') x WHERE x NOT IN ('atomic_update_unavailable','write_permission_unverified','campaign_status_unverified','provider_strategy_unverified')) THEN RETURN false; END IF;
 END IF;
 UPDATE kits_autobid_schedule_private.mock_claim SET state='recorded',result=p_result WHERE id=p_claim;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;

-- Service role only, with an independently revalidated administrator session.
CREATE FUNCTION public.kits_formal_mock_control(p_actor uuid,p_session uuid,p_operators uuid[],p_enabled boolean,p_operation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE existing kits_autobid_schedule_private.mock_control_operation%rowtype;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_operators IS NULL OR p_enabled IS NULL OR p_operation IS NULL THEN RETURN false; END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 -- Match worker order: global lock before member locks to avoid stop/claim
 -- inversion when the same person is both owner and administrator.
 PERFORM 1 FROM kits_autobid_schedule_private.mock_control WHERE id FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_actor) THEN RETURN false; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_actor AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO existing FROM kits_autobid_schedule_private.mock_control_operation WHERE id=p_operation;
 IF FOUND THEN RETURN existing.actor_id=p_actor AND existing.enabled=p_enabled; END IF;
 UPDATE kits_autobid_schedule_private.mock_control SET enabled=p_enabled,generation=generation+1 WHERE id;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO kits_autobid_schedule_private.mock_control_operation(id,actor_id,enabled) VALUES(p_operation,p_actor,p_enabled);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_mock_discover(uuid),public.kits_formal_mock_claim(uuid,uuid,bigint),public.kits_formal_mock_load(uuid,uuid,bigint,bigint),public.kits_formal_mock_append(uuid,uuid,bigint,bigint,jsonb),public.kits_formal_mock_control(uuid,uuid,uuid[],boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_discover(uuid),public.kits_formal_mock_claim(uuid,uuid,bigint),public.kits_formal_mock_load(uuid,uuid,bigint,bigint),public.kits_formal_mock_append(uuid,uuid,bigint,bigint,jsonb),public.kits_formal_mock_control(uuid,uuid,uuid[],boolean,uuid) TO service_role;
COMMIT;
