insert into auth.users(id,email_confirmed_at) values ('11111111-1111-4111-8111-111111111111',null),('22222222-2222-4222-8222-222222222222',null);
insert into auth.identities values ('11111111-1111-4111-8111-111111111111','custom:naver');
insert into auth.sessions values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',null),('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222',null);
insert into public.kitsnode_member_consents select id,'2026-11-23','2026-11-23',now() from auth.users;
insert into public.kitsnode_email_profiles(user_id,username,name,phone,company) values ('11111111-1111-4111-8111-111111111111','naveruser','Old','01012345678','Keep'),('22222222-2222-4222-8222-222222222222','otheruser','Other','01012345678',null);
select set_config('request.test_user','11111111-1111-4111-8111-111111111111',false),set_config('request.test_session','33333333-3333-4333-8333-333333333333',false);
do $$ begin
 if public.kitsnode_update_member_profile('22222222-2222-4222-8222-222222222222','Wrong','01011112222','') <> 'verification_required' then raise exception 'wrong subject accepted'; end if;
 if public.kitsnode_update_member_profile('11111111-1111-4111-8111-111111111111','Naver','01011112222','Keep') <> 'updated' then raise exception 'naver update rejected'; end if;
 if not exists(select 1 from public.kitsnode_email_profiles where name='Naver' and phone='01011112222' and company='Keep') then raise exception 'wrong saved values'; end if;
 if has_function_privilege('anon','public.kitsnode_update_member_profile(uuid,text,text,text)','execute') then raise exception 'anon execute'; end if;
end $$;
select set_config('request.test_user','22222222-2222-4222-8222-222222222222',false),set_config('request.test_session','44444444-4444-4444-8444-444444444444',false);
do $$ begin if public.kitsnode_update_member_profile('22222222-2222-4222-8222-222222222222','Bad','01011112222','') <> 'verification_required' then raise exception 'unverified identity accepted'; end if; end $$;
select set_config('request.test_user','11111111-1111-4111-8111-111111111111',false),set_config('request.test_session','33333333-3333-4333-8333-333333333333',false);
update auth.sessions set not_after=now()-interval '1 second' where user_id='11111111-1111-4111-8111-111111111111';
do $$ begin if public.kitsnode_update_member_profile('11111111-1111-4111-8111-111111111111','Bad','01011112222','') <> 'verification_required' then raise exception 'expired session accepted'; end if; end $$;
