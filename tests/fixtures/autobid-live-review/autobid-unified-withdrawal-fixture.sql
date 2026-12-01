-- Scratch-only integration: the candidate retry invokes this one transaction.
-- A production implementation needs exact real-schema validation and migration.
create function public.kits_autobid_withdraw_guarded(p_subject uuid,p_operator_ids uuid[]) returns text language plpgsql security definer set search_path=pg_catalog as $$
declare outcome text;
begin
 if p_subject is null or p_operator_ids is null or cardinality(p_operator_ids)=0 or array_position(p_operator_ids,null) is not null then return 'configuration_unavailable';end if;
 begin
  perform kits_autobid_durable_candidate.scrub_member(p_subject);
  perform qp_trial_lifecycle_fixture.scrub_subject(p_subject);
  outcome:=public.kits_customer_withdraw_direct(p_subject,p_operator_ids);
  if outcome<>'complete' then raise exception using errcode='PZ001';end if;
  return 'complete';
 exception when sqlstate 'PZ001' then return outcome;end;
end $$;
revoke all on function public.kits_autobid_withdraw_guarded(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.kits_autobid_withdraw_guarded(uuid,uuid[]) to service_role;
