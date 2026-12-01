-- Synthetic stand-in for the historical real one-shot trial; never connected to
-- production. Its audit rows are retained with replacement identifiers.
create schema qp_trial_lifecycle_fixture;
create table qp_trial_lifecycle_fixture.test_config(attempt_id uuid primary key,expected_owner uuid not null,enabled boolean not null);
create table qp_trial_lifecycle_fixture.approval(attempt_id uuid primary key,actor uuid not null,session_id uuid not null,connection_id uuid not null,customer_id text not null,campaign_id text not null,group_id text not null,product_id text not null,original_bid int,test_bid int,restore_bid int);
create table qp_trial_lifecycle_fixture.attempt(attempt_id uuid primary key,actor uuid not null,session_id uuid not null,connection_id uuid not null,phase text,final_status text);
create table qp_trial_lifecycle_fixture.audit(seq bigint primary key,actor uuid not null,session_id uuid not null,attempt_id uuid not null,action text not null,recorded_at timestamptz not null default now());
create table qp_trial_lifecycle_fixture.retained_summary(attempt_id uuid primary key,original_bid int,test_bid int,restore_bid int,phase text,final_status text);
create function qp_trial_lifecycle_fixture.scrub_subject(subject uuid) returns void language plpgsql security definer set search_path='' as $$
declare t record; new_attempt uuid; actor_alias uuid; session_alias uuid;
begin
 for t in select c.attempt_id,c.enabled,c.expected_owner from qp_trial_lifecycle_fixture.test_config c where c.expected_owner=subject or exists(select 1 from qp_trial_lifecycle_fixture.audit a where a.attempt_id=c.attempt_id and a.actor=subject) loop
  -- Never retire an active or incomplete financial trial. Fail the complete
  -- withdrawal transaction until an operator has reconciled it.
  if t.expected_owner<>subject then
   -- The other owner's source record must remain live. Only the departing
   -- actor's audit identity is replaced; owner-bound approval/attempt fields
   -- are not safely separable and therefore fail closed if they refer to them.
   if exists(select 1 from qp_trial_lifecycle_fixture.approval where attempt_id=t.attempt_id and actor=subject) or exists(select 1 from qp_trial_lifecycle_fixture.attempt where attempt_id=t.attempt_id and actor=subject) then raise exception 'shared_trial_binding';end if;
   actor_alias:=gen_random_uuid();session_alias:=gen_random_uuid();
   update qp_trial_lifecycle_fixture.audit set actor=actor_alias,session_id=session_alias where attempt_id=t.attempt_id and actor=subject;
   continue;
  end if;
  if t.enabled or exists(select 1 from qp_trial_lifecycle_fixture.attempt x where x.attempt_id=t.attempt_id and x.final_status is distinct from 'restored') then raise exception 'trial_not_reconciled';end if;
  new_attempt:=gen_random_uuid();actor_alias:=gen_random_uuid();session_alias:=gen_random_uuid();
  insert into qp_trial_lifecycle_fixture.retained_summary select new_attempt,a.original_bid,a.test_bid,a.restore_bid,x.phase,x.final_status from qp_trial_lifecycle_fixture.approval a join qp_trial_lifecycle_fixture.attempt x using(attempt_id) where a.attempt_id=t.attempt_id;
  if not found then raise exception 'trial_summary_missing';end if;
  update qp_trial_lifecycle_fixture.audit set attempt_id=new_attempt,actor=case when actor=subject then actor_alias else actor end,session_id=case when actor=subject then session_alias else session_id end where attempt_id=t.attempt_id;
  delete from qp_trial_lifecycle_fixture.approval where attempt_id=t.attempt_id;
  delete from qp_trial_lifecycle_fixture.attempt where attempt_id=t.attempt_id;
  delete from qp_trial_lifecycle_fixture.test_config where attempt_id=t.attempt_id;
 end loop;
 -- A shared owner may already have retired the trial while preserving audit.
 -- Replace only this actor in any remaining retained audit rows.
 actor_alias:=gen_random_uuid();session_alias:=gen_random_uuid();
 update qp_trial_lifecycle_fixture.audit set actor=actor_alias,session_id=session_alias where actor=subject;
 -- Unknown owner-bound orphan references cannot be silently discarded.
 if exists(select 1 from qp_trial_lifecycle_fixture.approval where actor=subject) or exists(select 1 from qp_trial_lifecycle_fixture.attempt where actor=subject) then raise exception 'orphan_trial_identity';end if;
end $$;
-- Fail closed if Auth Admin or another caller bypasses the coordinated wrapper.
-- This trigger only checks existence: it does not take audit/operation locks.
create function qp_trial_lifecycle_fixture.block_unprepared_delete() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='UPDATE' and new.deleted_at is null then return new;end if;
 if exists(select 1 from qp_trial_lifecycle_fixture.test_config where expected_owner=old.id) or exists(select 1 from qp_trial_lifecycle_fixture.audit where actor=old.id) or exists(select 1 from qp_trial_lifecycle_fixture.approval where actor=old.id) or exists(select 1 from qp_trial_lifecycle_fixture.attempt where actor=old.id) then raise exception 'trial_cleanup_required';end if;
 if TG_OP='UPDATE' then return new;end if;
 return old;
end $$;
create trigger mock_trial_delete_guard before delete on auth.users for each row execute function qp_trial_lifecycle_fixture.block_unprepared_delete();
create trigger mock_trial_soft_delete_guard before update of deleted_at on auth.users for each row execute function qp_trial_lifecycle_fixture.block_unprepared_delete();
revoke all on function qp_trial_lifecycle_fixture.scrub_subject(uuid) from public,anon,authenticated,service_role;
