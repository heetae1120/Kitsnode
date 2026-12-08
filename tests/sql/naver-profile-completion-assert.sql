insert into auth.users values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222'),('44444444-4444-4444-8444-444444444444');
insert into auth.identities values ('11111111-1111-4111-8111-111111111111','custom:naver'),('22222222-2222-4222-8222-222222222222','custom:naver'),('44444444-4444-4444-8444-444444444444','custom:naver'),('44444444-4444-4444-8444-444444444444','email');
insert into auth.sessions values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',null),('55555555-5555-4555-8555-555555555555','22222222-2222-4222-8222-222222222222',null);
insert into public.kitsnode_member_consents select id,'2026-11-23','2026-11-23',now() from auth.users;
insert into public.kitsnode_email_profiles(user_id,username,name,phone,company) values ('22222222-2222-4222-8222-222222222222','existing','Existing','01012345678','Keep'),('44444444-4444-4444-8444-444444444444','emailuser','Email','01012345678',null);
select set_config('request.test_user','11111111-1111-4111-8111-111111111111',false),set_config('request.test_session','33333333-3333-4333-8333-333333333333',false);
do $$ begin
 if not public.kitsnode_my_naver_profile_pending() then raise exception 'new naver user not pending'; end if;
 if public.kitsnode_complete_naver_profile_v2('11111111-1111-4111-8111-111111111111',null,'Test','01012345678','','one@example.test',true,false)<>'invalid_input' then raise exception 'consent bypass'; end if;
 if public.kitsnode_complete_naver_profile_v2('22222222-2222-4222-8222-222222222222',null,'Test','01012345678','','one@example.test',true,true)<>'verification_required' then raise exception 'wrong subject'; end if;
 if public.kitsnode_complete_naver_profile_v2('11111111-1111-4111-8111-111111111111',null,'Test','01012345678','','one@example.test',true,true)<>'created' then raise exception 'create failed'; end if;
 if public.kitsnode_my_naver_profile_pending() or not exists(select 1 from public.kitsnode_email_profiles where user_id='11111111-1111-4111-8111-111111111111' and username is null and contact_email='one@example.test') then raise exception 'wrong saved data'; end if;
 if has_function_privilege('anon','public.kitsnode_complete_naver_profile_v2(uuid,text,text,text,text,text,boolean,boolean)','execute') then raise exception 'anon execute'; end if;
end $$;
select set_config('request.test_user','22222222-2222-4222-8222-222222222222',false),set_config('request.test_session','55555555-5555-4555-8555-555555555555',false);
do $$ begin
 if not public.kitsnode_my_naver_profile_pending() then raise exception 'incomplete naver user not pending'; end if;
 if public.kitsnode_complete_naver_profile_v2('22222222-2222-4222-8222-222222222222',null,'Existing','01012345678','Keep','two@example.test',true,true)<>'updated' then raise exception 'update failed'; end if;
 if public.kitsnode_my_naver_profile_pending() or not exists(select 1 from public.kitsnode_email_profiles where username='existing' and name='Existing' and company='Keep' and contact_email='two@example.test') then raise exception 'existing values overwritten'; end if;
end $$;
select set_config('request.test_user','44444444-4444-4444-8444-444444444444',false);
do $$ begin if public.kitsnode_my_naver_profile_pending() then raise exception 'linked email user incorrectly pending'; end if; end $$;
