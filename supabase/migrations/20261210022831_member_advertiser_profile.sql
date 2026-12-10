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
