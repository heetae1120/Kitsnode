-- ISOLATED TEST ONLY. This does not authorize any provider writes. The draft
-- flag defaults OFF and this fixture must never be used as a migration.
create table kits_autobid_durable_candidate.live_draft_gate(enabled boolean not null default false check(enabled in (true,false)));
insert into kits_autobid_durable_candidate.live_draft_gate values(false);
create table kits_autobid_durable_candidate.live_draft_state(scope_id uuid primary key references kits_autobid_durable_candidate.scope(id),owner_id uuid not null,rule_revision bigint not null,active boolean not null,policy_version text not null,policy_hash text not null,changed_at timestamptz not null);
create table kits_autobid_durable_candidate.live_draft_event(operation_id uuid primary key,scope_id uuid not null references kits_autobid_durable_candidate.scope(id),actor_id uuid not null,action text not null,rule_revision bigint not null,policy_version text not null,policy_hash text not null,created_at timestamptz not null default clock_timestamp());
alter table kits_autobid_durable_candidate.live_draft_gate enable row level security;
alter table kits_autobid_durable_candidate.live_draft_state enable row level security;
alter table kits_autobid_durable_candidate.live_draft_event enable row level security;
revoke all on kits_autobid_durable_candidate.live_draft_gate,kits_autobid_durable_candidate.live_draft_state,kits_autobid_durable_candidate.live_draft_event from public,anon,authenticated,service_role;
create function public.autobid_live_draft_candidate(p_operation uuid,p_scope uuid,p_action text,p_revision bigint,p_version text,p_hash text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid();sid uuid;owner uuid;s kits_autobid_durable_candidate.scope%rowtype;a kitsnode_ads_private.connections%rowtype;e kits_autobid_durable_candidate.live_draft_event%rowtype;
begin
 if not coalesce((select enabled from kits_autobid_durable_candidate.live_draft_gate),false) or actor is null or p_operation is null or p_scope is null or p_action not in ('accept','revoke') or p_revision is null or p_revision<0 or p_version is distinct from 'autobid-live-draft-v1' or p_hash is distinct from '6adbd8478f6b2e9fffe5f338e3e73ddd4e5daf2eb48f7b5365d851d5dd185b3f' then return null;end if;
 sid:=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid;
 select owner_id into owner from kits_autobid_durable_candidate.scope where id=p_scope;if owner is null or owner<>actor then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended(owner::text,0));
 if exists(select 1 from kitsnode_member_private.deletion_access_blocks where subject_id=owner) then return null;end if;
 perform 1 from auth.users where id=owner and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()) for update;if not found then return null;end if;
 perform 1 from auth.sessions where id=sid and user_id=actor and (not_after is null or not_after>clock_timestamp()) for update;if not found then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_operation::text,0));
 select * into a from kitsnode_ads_private.connections where id=(select connection_id from kits_autobid_durable_candidate.scope where id=p_scope) and user_id=owner for update;if not found then return null;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope and owner_id=owner for update;if not found then return null;end if;
 select * into e from kits_autobid_durable_candidate.live_draft_event where operation_id=p_operation;
 if found then if e.scope_id<>p_scope or e.actor_id<>actor or e.action<>p_action or e.rule_revision<>p_revision or e.policy_version<>p_version or e.policy_hash<>p_hash then return null;end if;return jsonb_build_object('ok',true,'mode','draft_only');end if;
 if p_action='accept' and (a.status<>'read_connected' or a.customer_id is distinct from s.customer_id or a.revision is distinct from s.connection_revision or not s.rule_configured or s.timed_strategy is null or s.running or s.rule_revision<>p_revision) then return null;end if;
 if p_action='revoke' and not exists(select 1 from kits_autobid_durable_candidate.live_draft_state where scope_id=p_scope and owner_id=owner and active) then return null;end if;
 insert into kits_autobid_durable_candidate.live_draft_state values(p_scope,owner,p_revision,p_action='accept',p_version,p_hash,clock_timestamp()) on conflict(scope_id) do update set rule_revision=excluded.rule_revision,active=excluded.active,policy_version=excluded.policy_version,policy_hash=excluded.policy_hash,changed_at=excluded.changed_at;
 insert into kits_autobid_durable_candidate.live_draft_event(operation_id,scope_id,actor_id,action,rule_revision,policy_version,policy_hash) values(p_operation,p_scope,actor,p_action,p_revision,p_version,p_hash);
 return jsonb_build_object('ok',true,'mode','draft_only');
exception when invalid_text_representation or numeric_value_out_of_range then return null;
end $$;
revoke all on function public.autobid_live_draft_candidate(uuid,uuid,text,bigint,text,text) from public,anon,service_role;
grant execute on function public.autobid_live_draft_candidate(uuid,uuid,text,bigint,text,text) to authenticated;
