-- Isolated mock-only candidate. Not wired to a live bidding worker.
-- Every Asia/Seoul window has independent ranks and a capped maximum bid.
-- Lifecycle integration and hour-slot scheduling are required before deployment.
alter table kits_autobid_durable_candidate.scope add column timed_strategy jsonb;

create function public.autobid_durable_candidate_save_timed_strategy(p_operation uuid,p_scope uuid,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); owner uuid; sid uuid; s kits_autobid_durable_candidate.scope%rowtype; a kitsnode_ads_private.connections%rowtype; op kits_autobid_durable_candidate.operation%rowtype; w jsonb;
begin
 if actor is null or p_operation is null or p_scope is null or jsonb_typeof(p_payload) is distinct from 'object'
  or p_payload-ARRAY['windows','expectedControlVersion','expectedVersion']<>'{}'::jsonb
  or not(p_payload ?& ARRAY['windows','expectedControlVersion','expectedVersion']) then return null; end if;
 if exists(select 1 from jsonb_each(p_payload) e where e.key<>'windows' and (jsonb_typeof(e.value) is distinct from 'number' or (e.value#>>'{}') !~ '^(0|[1-9][0-9]{0,17})$')) or jsonb_typeof(p_payload->'windows') is distinct from 'array' then return null; end if;
 w:=p_payload->'windows'; if jsonb_array_length(w)<1 or jsonb_array_length(w)>42 then return null; end if;
 if exists(select 1 from jsonb_array_elements(w) t(item) where jsonb_typeof(item) is distinct from 'object' or item-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb or not(item ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) or exists(select 1 from jsonb_each(item) e where jsonb_typeof(e.value) is distinct from 'number' or (e.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) then return null; end if;
 if exists(select 1 from jsonb_array_elements(w) t(item) where (item->>'day')::int not between 0 and 6 or (item->>'startMinute')::int not between 0 and 1439 or (item->>'endMinute')::int not between 1 and 1440 or (item->>'startMinute')::int >= (item->>'endMinute')::int or (item->>'pcRank')::int not between 1 and 3 or (item->>'mobileRank')::int not between 1 and 4 or (item->>'maxBid')::int not between 50 and 100000 or (item->>'maxBid')::int % 10 <> 0) then return null; end if;
 if exists(select 1 from jsonb_array_elements(w) with ordinality x(a,i) cross join jsonb_array_elements(w) with ordinality y(b,j) where x.i<y.j and x.a->>'day'=y.b->>'day' and (x.a->>'startMinute')::int<(y.b->>'endMinute')::int and (y.b->>'startMinute')::int<(x.a->>'endMinute')::int) then return null; end if;
 sid:=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid;
 select owner_id into owner from kits_autobid_durable_candidate.scope where id=p_scope; if owner is null or owner<>actor then return null; end if;
 if not kits_autobid_durable_candidate.lock_unreserved_members(array[owner]) then return null;end if;
 perform 1 from auth.users where id=owner and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()) for update; if not found then return null; end if;
 perform 1 from auth.sessions where id=sid and user_id=actor and (not_after is null or not_after>clock_timestamp()) for update; if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_operation::text,0));
 select * into a from kitsnode_ads_private.connections where id=(select connection_id from kits_autobid_durable_candidate.scope where id=p_scope) and user_id=owner for update; if not found then return null; end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope and owner_id=owner for update; if not found then return null; end if;
 select * into op from kits_autobid_durable_candidate.operation where id=p_operation for update;
 if found then if op.actor_id<>actor or op.scope_id<>p_scope or op.action<>'timed_strategy' or op.payload<>p_payload then return null; end if; return jsonb_build_object('result',op.result); end if;
 if a.status<>'read_connected' or a.customer_id is distinct from s.customer_id or a.revision is distinct from s.connection_revision or not s.consent or not s.rule_configured or s.running or s.execution<>'mock' or (p_payload->>'expectedControlVersion')::bigint<>s.control_version or (p_payload->>'expectedVersion')::bigint<>s.rule_revision or exists(select 1 from jsonb_array_elements(w) t(item) where (item->>'maxBid')::int not between s.min_bid and s.max_bid) then
  insert into kits_autobid_durable_candidate.operation(id,actor_id,scope_id,action,payload,result) values(p_operation,actor,p_scope,'timed_strategy',p_payload,false); return jsonb_build_object('result',false);
 end if;
 -- Clear legacy strategy so existing legacy scheduler cannot run old settings.
 update kits_autobid_durable_candidate.scope set mock_strategy=null,timed_strategy=jsonb_build_object('version',1,'timezone','Asia/Seoul','windows',w),rule_revision=rule_revision+1,control_version=control_version+1 where id=p_scope;
 insert into kits_autobid_durable_candidate.operation(id,actor_id,scope_id,action,payload,result) values(p_operation,actor,p_scope,'timed_strategy',p_payload,true);
 return jsonb_build_object('result',true);
exception when invalid_text_representation or numeric_value_out_of_range then return null;
end $$;
revoke all on function public.autobid_durable_candidate_save_timed_strategy(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.autobid_durable_candidate_save_timed_strategy(uuid,uuid,jsonb) to authenticated;

create function public.autobid_durable_candidate_get_timed_strategy(p_connection uuid,p_owner uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare status jsonb; strategy jsonb;
begin
 if auth.uid() is distinct from p_owner then return null; end if;
 status:=kits_autobid_durable_candidate.read_status(p_connection,p_owner);
 if status is null or status->>'found'<>'true' or status->>'unresolved'='true' then return null; end if;
 select timed_strategy into strategy from kits_autobid_durable_candidate.scope where connection_id=p_connection and owner_id=p_owner;
 return jsonb_build_object('ruleId',status->>'ruleId','strategy',strategy,'revision',(status->>'revision')::bigint,'controlVersion',(status->>'controlVersion')::bigint,'minBid',(status->>'minBid')::int,'maxBid',(status->>'maxBid')::int,'mode','shadow','execution','disabled');
end $$;
revoke all on function public.autobid_durable_candidate_get_timed_strategy(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.autobid_durable_candidate_get_timed_strategy(uuid,uuid) to authenticated;

-- Bind the configured connection and scope within the same DB transaction as
-- the save. read_status takes the normal member/session/connection/scope locks;
-- the underlying save rechecks authorization, consent and both versions.
create function public.autobid_durable_candidate_save_timed_strategy_bound(p_operation uuid,p_scope uuid,p_connection uuid,p_owner uuid,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare status jsonb;
begin
 if auth.uid() is distinct from p_owner or p_scope is null or p_connection is null then return null; end if;
 status:=kits_autobid_durable_candidate.read_status(p_connection,p_owner);
 if status is null or status->>'found'<>'true' or status->>'unresolved'='true' or status->>'ruleId' is distinct from p_scope::text then return null; end if;
 return public.autobid_durable_candidate_save_timed_strategy(p_operation,p_scope,p_payload);
end $$;
revoke all on function public.autobid_durable_candidate_save_timed_strategy_bound(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.autobid_durable_candidate_save_timed_strategy_bound(uuid,uuid,uuid,uuid,jsonb) to authenticated;
