\set ON_ERROR_STOP on
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into auth.sessions(id,user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','22222222-2222-4222-8222-222222222222');
set role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
select set_config('request.jwt.claim.session_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
insert into public.kitsnode_advertiser_profiles(user_id,advertiser_name,ad_account_id,desired_permission)
values ('11111111-1111-4111-8111-111111111111','첫 계정','123','view');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
select set_config('request.jwt.claim.session_id','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
insert into public.kitsnode_advertiser_profiles(user_id,advertiser_name,ad_account_id,desired_permission)
values ('22222222-2222-4222-8222-222222222222','두 번째 계정','456','manage');
do $$ begin
  if (select count(*) from public.kitsnode_advertiser_profiles) <> 1 then raise exception 'cross-user read'; end if;
  update public.kitsnode_advertiser_profiles set advertiser_name='forged' where user_id='11111111-1111-4111-8111-111111111111';
  if found then raise exception 'cross-user update'; end if;
  begin
    insert into public.kitsnode_advertiser_profiles(user_id,advertiser_name,ad_account_id,desired_permission)
    values ('11111111-1111-4111-8111-111111111111','forged','999','view')
    on conflict (user_id) do update set advertiser_name=excluded.advertiser_name;
    raise exception 'cross-user upsert';
  exception when insufficient_privilege then null;
    when raise_exception then if sqlerrm <> 'member_session_invalid' then raise; end if; end;
  begin
    update public.kitsnode_advertiser_profiles set user_id='11111111-1111-4111-8111-111111111111' where user_id='22222222-2222-4222-8222-222222222222';
    raise exception 'cross-user reassign';
  exception when insufficient_privilege then null;
    when raise_exception then if sqlerrm <> 'member_session_invalid' then raise; end if; end;
  begin
    update public.kitsnode_advertiser_profiles set updated_at='2000-01-01' where user_id='22222222-2222-4222-8222-222222222222';
    raise exception 'timestamp forged';
  exception when insufficient_privilege then null; end;
  update public.kitsnode_advertiser_profiles set desired_permission='view' where user_id='22222222-2222-4222-8222-222222222222';
  if not found then raise exception 'own update denied'; end if;
  insert into public.kitsnode_advertiser_profiles(user_id,advertiser_name,ad_account_id,desired_permission)
  values ('22222222-2222-4222-8222-222222222222','두 번째 수정','789','manage')
  on conflict (user_id) do update set user_id=excluded.user_id,advertiser_name=excluded.advertiser_name,ad_account_id=excluded.ad_account_id,desired_permission=excluded.desired_permission;
  if not exists (select from public.kitsnode_advertiser_profiles where user_id='22222222-2222-4222-8222-222222222222' and ad_account_id='789' and desired_permission='manage') then raise exception 'own upsert failed'; end if;
end $$;
reset role;
-- Existing JWT must not read or write after withdrawal begins.
insert into kitsnode_member_private.deletion_access_blocks values ('22222222-2222-4222-8222-222222222222','22222222-2222-4222-8222-222222222222');
set role authenticated;
do $$ begin
 if exists(select from public.kitsnode_advertiser_profiles) then raise exception 'blocked user read'; end if;
 begin
  insert into public.kitsnode_advertiser_profiles(user_id,advertiser_name,ad_account_id,desired_permission)
  values ('22222222-2222-4222-8222-222222222222','blocked','321','view')
  on conflict (user_id) do update set advertiser_name=excluded.advertiser_name;
  raise exception 'blocked user upsert';
 exception when raise_exception then if sqlerrm not in ('member_deletion_in_progress') then raise; end if;
           when insufficient_privilege then null; end;
end $$;
reset role;
delete from kitsnode_member_private.deletion_access_blocks;
delete from auth.sessions where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
set role authenticated;
do $$ begin
 if exists(select from public.kitsnode_advertiser_profiles) then raise exception 'revoked session read'; end if;
 update public.kitsnode_advertiser_profiles set advertiser_name='revoked' where user_id='22222222-2222-4222-8222-222222222222';
 if found then raise exception 'revoked session update'; end if;
end $$;
reset role;
delete from auth.users where id='11111111-1111-4111-8111-111111111111';
do $$ begin
  if exists(select from public.kitsnode_advertiser_profiles where user_id='11111111-1111-4111-8111-111111111111') then raise exception 'cascade failed'; end if;
  if not exists(select from public.kitsnode_advertiser_profiles where user_id='22222222-2222-4222-8222-222222222222') then raise exception 'other user lost'; end if;
end $$;
set role service_role;
do $$ begin if (select count(*) from public.kitsnode_advertiser_profiles) <> 1 then raise exception 'intranet service select failed'; end if; end $$;
reset role;
