insert into auth.users values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
insert into auth.identities values('11111111-1111-4111-8111-111111111111','custom:naver');
insert into auth.sessions values('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',null);
select set_config('request.test_user','11111111-1111-4111-8111-111111111111',false),set_config('request.test_session','33333333-3333-4333-8333-333333333333',false);
do $$ begin
 if not public.kitsnode_my_naver_profile_pending() then raise exception 'missing pending'; end if;
 if public.kitsnode_complete_naver_profile('22222222-2222-4222-8222-222222222222','test123','테스트','01012345678','','test@example.test',true,true)<>'verification_required' then raise exception 'wrong user accepted'; end if;
 if public.kitsnode_complete_naver_profile('11111111-1111-4111-8111-111111111111','test123','테스트','01012345678','','test@example.test',true,true)<>'consent_required' then raise exception 'missing consent accepted'; end if;
end $$;
insert into public.kitsnode_member_consents values('11111111-1111-4111-8111-111111111111','2026-11-23','2026-11-23',now());
do $$ begin
 if public.kitsnode_complete_naver_profile('11111111-1111-4111-8111-111111111111','test123','테스트','01012345678','','test@example.test',true,false)<>'invalid_input' then raise exception 'missing collection consent accepted'; end if;
 if public.kitsnode_complete_naver_profile('11111111-1111-4111-8111-111111111111','test123','테스트','01012345678','','test@example.test',true,true)<>'created' then raise exception 'profile creation failed'; end if;
 if public.kitsnode_my_naver_profile_pending() then raise exception 'pending remains'; end if;
 if public.kitsnode_complete_naver_profile('11111111-1111-4111-8111-111111111111','test123','테스트','01012345678','','test@example.test',true,true)<>'already_registered' then raise exception 'retry failed'; end if;
 if has_function_privilege('anon','public.kitsnode_complete_naver_profile(uuid,text,text,text,text,text,boolean,boolean)','execute') then raise exception 'anon execute'; end if;
end $$;

select set_config('request.test_user','22222222-2222-4222-8222-222222222222',false);
do $$ begin
 if public.kitsnode_complete_naver_profile('22222222-2222-4222-8222-222222222222','user222','테스트','01012345678','','x@example.test',true,true)<>'verification_required' then raise exception 'foreign session accepted'; end if;
end $$;
select set_config('request.test_user','11111111-1111-4111-8111-111111111111',false);
update auth.sessions set not_after=now()-interval '1 second';
do $$ begin
 if public.kitsnode_complete_naver_profile('11111111-1111-4111-8111-111111111111','test123','테스트','01012345678','','test@example.test',true,true)<>'verification_required' then raise exception 'expired session accepted'; end if;
end $$;
