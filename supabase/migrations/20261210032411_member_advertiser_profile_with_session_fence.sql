-- Self-reported details only. These values do not confer or prove Naver access.
create table public.kitsnode_advertiser_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  advertiser_name text not null check (char_length(btrim(advertiser_name)) between 1 and 100),
  ad_account_id text not null check (ad_account_id ~ '^[1-9][0-9]{0,15}$'),
  desired_permission text not null check (desired_permission in ('view', 'manage')),
  updated_at timestamptz not null default now()
);

alter table public.kitsnode_advertiser_profiles enable row level security;
revoke all on public.kitsnode_advertiser_profiles from public, anon, authenticated;
grant select on public.kitsnode_advertiser_profiles to authenticated;
grant insert (user_id, advertiser_name, ad_account_id, desired_permission) on public.kitsnode_advertiser_profiles to authenticated;
grant update (user_id, advertiser_name, ad_account_id, desired_permission) on public.kitsnode_advertiser_profiles to authenticated;
grant select on public.kitsnode_advertiser_profiles to service_role;
create policy advertiser_profile_select on public.kitsnode_advertiser_profiles
  for select to authenticated using ((select auth.uid()) = user_id);
create policy advertiser_profile_insert on public.kitsnode_advertiser_profiles
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy advertiser_profile_update on public.kitsnode_advertiser_profiles
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
-- A signed JWT can outlive a deleted Auth session. Require both a live
-- session and the existing member deletion fence when reading or writing.
create function kitsnode_member_private.advertiser_profile_access_allowed() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare subject uuid := (select auth.uid()); sid_text text := (select auth.jwt())->>'session_id';
begin
  if subject is null or coalesce(sid_text,'') !~* '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' then return false; end if;
  return kitsnode_member_private.deletion_access_allowed() and exists(
    select 1 from auth.sessions s where s.id=sid_text::uuid and s.user_id=subject
      and (s.not_after is null or s.not_after>pg_catalog.clock_timestamp())
  );
end;
$$;
revoke all on function kitsnode_member_private.advertiser_profile_access_allowed() from public, anon;
grant execute on function kitsnode_member_private.advertiser_profile_access_allowed() to authenticated;
create policy deletion_gate on public.kitsnode_advertiser_profiles as restrictive
  for all to authenticated using ((select kitsnode_member_private.advertiser_profile_access_allowed()))
  with check ((select kitsnode_member_private.advertiser_profile_access_allowed()));

-- Serialize writes with withdrawal reservation and recheck the live session
-- under a row lock. RLS alone checks a snapshot and cannot close this race.
create function kitsnode_member_private.protect_advertiser_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare subject uuid := (select auth.uid()); sid uuid; session_end timestamptz;
begin
  if subject is null or subject is distinct from new.user_id or
     coalesce((select auth.jwt())->>'session_id','') !~* '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' then
    raise exception 'member_session_invalid';
  end if;
  sid := ((select auth.jwt())->>'session_id')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(subject::text,0));
  if exists(select 1 from kitsnode_member_private.deletion_access_blocks where subject_id=subject) then
    raise exception 'member_deletion_in_progress';
  end if;
  select not_after into session_end from auth.sessions where id=sid and user_id=subject for share;
  if not found or (session_end is not null and session_end<=pg_catalog.clock_timestamp()) then
    raise exception 'member_session_invalid';
  end if;
  return new;
end;
$$;
revoke all on function kitsnode_member_private.protect_advertiser_profile() from public, anon, authenticated;
create trigger advertiser_profile_deletion_fence before insert or update on public.kitsnode_advertiser_profiles
  for each row execute function kitsnode_member_private.protect_advertiser_profile();

create function public.kitsnode_advertiser_profile_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.kitsnode_advertiser_profile_touch() from public, anon, authenticated;
create trigger kitsnode_advertiser_profile_touch before update on public.kitsnode_advertiser_profiles
  for each row execute function public.kitsnode_advertiser_profile_touch();
