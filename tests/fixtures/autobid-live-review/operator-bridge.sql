-- ISOLATED MOCK CANDIDATE; no production deployment. Registry lock order must
-- be audited across every existing privileged route before release.
-- The registry is synced from KITS_AD_OPERATOR_IDS only by trusted operations.
-- This separate candidate table is a transaction-local bridge and must start
-- empty. It is never an alias of the shared protected registry.
do $$ begin if exists(select 1 from kits_autobid_durable_candidate.operator) then raise exception 'candidate_operator_table_not_empty';end if;end $$;

-- Authenticated clients cannot claim operator rights or supply a registry.
-- They may manage their own mock state (including emergency stop/revoke).
create or replace function public.autobid_durable_candidate_control(p_operation uuid,p_scope uuid,p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_action='start' or not exists(select 1 from kits_autobid_durable_candidate.scope where id=p_scope and owner_id=auth.uid()) then return null;end if;
 return kits_autobid_durable_candidate.control(p_operation,p_scope,p_action,p_payload);
end $$;
create or replace function public.autobid_durable_candidate_status(p_connection uuid,p_owner uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if auth.uid() is distinct from p_owner then return null;end if;
 return kits_autobid_durable_candidate.read_status(p_connection,p_owner);
end $$;
create or replace function public.autobid_durable_candidate_get_strategy(p_connection uuid,p_owner uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare status jsonb;strategy jsonb;
begin
 if auth.uid() is distinct from p_owner then return null;end if;
 status:=kits_autobid_durable_candidate.read_status(p_connection,p_owner);
 if status is null or status->>'found'<>'true' then return null;end if;
 select mock_strategy into strategy from kits_autobid_durable_candidate.scope where connection_id=p_connection and owner_id=p_owner;
 return jsonb_build_object('strategy',strategy,'revision',(status->>'revision')::bigint,'controlVersion',(status->>'controlVersion')::bigint,'mode','shadow','execution','disabled');
end $$;
revoke all on function public.autobid_durable_candidate_get_strategy(uuid,uuid) from public,anon,service_role;
grant execute on function public.autobid_durable_candidate_get_strategy(uuid,uuid) to authenticated;

-- Only a trusted service may provide the verified actor/session and its
-- current server-side operator list. Registry equality is checked while the
-- registry lock is held through the state change; the DB rechecks the session.
create function public.autobid_durable_candidate_operator_control(p_actor uuid,p_session uuid,p_operator_ids uuid[],p_operation uuid,p_scope uuid,p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare old_sub text:=current_setting('request.jwt.claim.sub',true);old_claims text:=current_setting('request.jwt.claims',true);result jsonb;owner uuid;
begin
 if p_actor is null or p_session is null or p_action not in ('start','stop') then return null;end if;
 perform kitsnode_member_private.assert_ads_operator(p_actor,p_operator_ids);
 select owner_id into owner from kits_autobid_durable_candidate.scope where id=p_scope;
 if owner is null then return null;end if;
 if not kits_autobid_durable_candidate.lock_unreserved_members(array[owner,p_actor]) then return null;end if;
 -- Same UUID order as the underlying control, before locking bridge rows.
 perform 1 from auth.users where id in (owner,p_actor) order by id for update;
 if exists(select 1 from kits_autobid_durable_candidate.operator where user_id=p_actor) then raise exception 'candidate_operator_table_not_empty';end if;
 insert into kits_autobid_durable_candidate.operator(user_id,active) values(p_actor,true);
 perform set_config('request.jwt.claim.sub',p_actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'session_id',p_session)::text,true);
 result:=kits_autobid_durable_candidate.control(p_operation,p_scope,p_action,p_payload);
 delete from kits_autobid_durable_candidate.operator where user_id=p_actor;
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 return result;
end $$;
revoke all on function public.autobid_durable_candidate_operator_control(uuid,uuid,uuid[],uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.autobid_durable_candidate_operator_control(uuid,uuid,uuid[],uuid,uuid,text,jsonb) to service_role;
