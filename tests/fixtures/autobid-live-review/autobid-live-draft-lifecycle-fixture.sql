-- ISOLATED TEST ONLY. Retained rows have no original user, scope or session ID.
-- Does not install or amend any production entry point.
create table kits_autobid_durable_candidate.live_draft_retained_event(id uuid primary key,owner_pseudonym uuid not null,action text not null,rule_revision bigint not null,policy_version text not null,policy_hash text not null,created_at timestamptz not null);
alter table kits_autobid_durable_candidate.live_draft_retained_event enable row level security;
revoke all on kits_autobid_durable_candidate.live_draft_retained_event from public,anon,authenticated,service_role;
create function kits_autobid_durable_candidate.scrub_live_draft(p_subject uuid) returns void language plpgsql security definer set search_path=pg_catalog as $$
declare alias uuid:=gen_random_uuid();
begin
 if p_subject is null then raise exception 'invalid_subject';end if;
 -- Existing mock lifecycle first takes this global lock, then member lock.
 perform pg_advisory_xact_lock(1936224353,1464090962);
 perform pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 perform 1 from auth.users where id=p_subject for update;if not found then raise exception 'subject_missing';end if;
 perform 1 from kitsnode_ads_private.connections where user_id=p_subject order by id for update;
 perform 1 from kits_autobid_durable_candidate.scope where owner_id=p_subject order by id for update;
 insert into kits_autobid_durable_candidate.live_draft_retained_event(id,owner_pseudonym,action,rule_revision,policy_version,policy_hash,created_at)
 select gen_random_uuid(),alias,e.action,e.rule_revision,e.policy_version,e.policy_hash,e.created_at from kits_autobid_durable_candidate.live_draft_event e join kits_autobid_durable_candidate.scope s on s.id=e.scope_id where s.owner_id=p_subject;
 delete from kits_autobid_durable_candidate.live_draft_event where scope_id in(select id from kits_autobid_durable_candidate.scope where owner_id=p_subject);
 delete from kits_autobid_durable_candidate.live_draft_state where owner_id=p_subject;
end $$;
create function kits_autobid_durable_candidate.guard_live_draft_delete() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if TG_OP='UPDATE' and new.deleted_at is null then return new;end if;
 if exists(select 1 from kits_autobid_durable_candidate.live_draft_state where owner_id=old.id) or exists(select 1 from kits_autobid_durable_candidate.live_draft_event where actor_id=old.id) then raise exception 'live_draft_cleanup_required';end if;
 if TG_OP='UPDATE' then return new;end if;return old;
end $$;
create trigger mock_live_draft_delete before delete on auth.users for each row execute function kits_autobid_durable_candidate.guard_live_draft_delete();
create trigger mock_live_draft_soft_delete before update of deleted_at on auth.users for each row execute function kits_autobid_durable_candidate.guard_live_draft_delete();
create function public.autobid_live_draft_mock_scrub(p_subject uuid) returns boolean language plpgsql security definer set search_path=pg_catalog as $$begin perform kits_autobid_durable_candidate.scrub_live_draft(p_subject);perform kits_autobid_durable_candidate.scrub_member(p_subject);return true;end$$;
revoke all on function kits_autobid_durable_candidate.scrub_live_draft(uuid),kits_autobid_durable_candidate.guard_live_draft_delete(),public.autobid_live_draft_mock_scrub(uuid) from public,anon,authenticated,service_role;
