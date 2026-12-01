-- ISOLATED CANDIDATE ONLY. Not an operational migration.
-- All deletion paths must call the coordinated transaction. The existence-only
-- trigger denies bypass, but requires every scope/operation writer to lock user
-- before creating rows. No provider write endpoint is enabled by this file.
create function kits_autobid_durable_candidate.scrub_member(p_subject uuid) returns void language plpgsql security definer set search_path=pg_catalog as $$
declare s record;new_scope uuid;owner_alias uuid:=gen_random_uuid();op_alias uuid:=gen_random_uuid();
begin
 if p_subject is null then raise exception 'invalid_subject';end if;
 perform pg_advisory_xact_lock(1936224353,1464090962);
 -- Existing production connection trigger and deletion reservation use this
 -- member advisory lock. Acquire it before the user row to avoid inversion.
 perform pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 perform 1 from auth.users where id=p_subject for update;if not found then raise exception 'subject_missing';end if;
 -- The actual connection follows the same user -> connection -> scope order.
 perform 1 from kitsnode_ads_private.connections where user_id=p_subject order by id for update;
 delete from kits_autobid_durable_candidate.operator where user_id=p_subject;
 for s in select * from kits_autobid_durable_candidate.scope where owner_id=p_subject order by id for update loop
  new_scope:=gen_random_uuid();
  insert into kits_autobid_durable_candidate.retained_scope values(new_scope,owner_alias);
  insert into kits_autobid_durable_candidate.retained_claim(id,retained_scope_id,actor_pseudonym,rule_revision,slot_ms,state,result)
   select gen_random_uuid(),new_scope,owner_alias,c.rule_revision,c.slot_ms,c.state,r.result from kits_autobid_durable_candidate.claim c left join kits_autobid_durable_candidate.result r on r.claim_id=c.id where c.scope_id=s.id;
  insert into kits_autobid_durable_candidate.retained_operation(id,retained_scope_id,actor_pseudonym,action,result,created_at)
   select gen_random_uuid(),new_scope,case when o.actor_id=p_subject then owner_alias else gen_random_uuid() end,o.action,o.result,o.created_at from kits_autobid_durable_candidate.operation o where o.scope_id=s.id;
  delete from kits_autobid_durable_candidate.result where claim_id in(select id from kits_autobid_durable_candidate.claim where scope_id=s.id);
  delete from kits_autobid_durable_candidate.claim where scope_id=s.id;
  delete from kits_autobid_durable_candidate.operation where scope_id=s.id;
  delete from kits_autobid_durable_candidate.scope where id=s.id;
 end loop;
 -- A departing operator may have actions in other owners' scopes. Keep these
 -- actions under a replacement actor and operation ID without changing scope.
 update kits_autobid_durable_candidate.operation set actor_id=op_alias,id=gen_random_uuid(),payload='{}'::jsonb where actor_id=p_subject;
end $$;
create function kits_autobid_durable_candidate.guard_auth_delete() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if TG_OP='UPDATE' and new.deleted_at is null then return new;end if;
 if exists(select 1 from kits_autobid_durable_candidate.scope where owner_id=old.id) or exists(select 1 from kits_autobid_durable_candidate.operation where actor_id=old.id) or exists(select 1 from kits_autobid_durable_candidate.operator where user_id=old.id) then raise exception 'autobid_cleanup_required';end if;
 if TG_OP='UPDATE' then return new;end if;
 return old;
end $$;
create trigger mock_durable_delete_guard before delete on auth.users for each row execute function kits_autobid_durable_candidate.guard_auth_delete();
create trigger mock_durable_soft_delete_guard before update of deleted_at on auth.users for each row execute function kits_autobid_durable_candidate.guard_auth_delete();
create function public.autobid_mock_withdraw(p_subject uuid) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform kits_autobid_durable_candidate.scrub_member(p_subject);
 delete from auth.users where id=p_subject;return found;
end $$;
create function public.autobid_mock_disconnect(p_owner uuid,p_connection uuid) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare changed boolean;
begin
 perform 1 from auth.users where id=p_owner for update;if not found then return false;end if;
 changed:=public.kits_ads_disconnect(p_owner,p_connection);if not changed then return false;end if;
 update kits_autobid_durable_candidate.scope set running=false,consent=false,rule_configured=false,mock_strategy=null,min_bid=50,max_bid=100000,max_change=10,reference_bid=600,rule_revision=rule_revision+1,control_version=control_version+1 where owner_id=p_owner and connection_id=p_connection;
 -- Prior strategy operation bodies can include the owner schedule; erase only
 -- these payloads while preserving action/result/time for audit.
 update kits_autobid_durable_candidate.operation set payload='{}'::jsonb where action='strategy' and scope_id in(select id from kits_autobid_durable_candidate.scope where owner_id=p_owner and connection_id=p_connection);
 return true;
end $$;
revoke all on function kits_autobid_durable_candidate.scrub_member(uuid),kits_autobid_durable_candidate.guard_auth_delete(),public.autobid_mock_withdraw(uuid),public.autobid_mock_disconnect(uuid,uuid) from public,anon,authenticated,service_role;
