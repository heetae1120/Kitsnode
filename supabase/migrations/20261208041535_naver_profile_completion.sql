-- Naver-only accounts need no password-login username. Existing values are preserved.
alter table public.kitsnode_email_profiles alter column username drop not null;
create or replace function public.kitsnode_my_naver_profile_pending() returns boolean language sql stable security definer set search_path='' as $$
 select case when (select auth.uid()) is null then false else
  exists(select 1 from auth.identities where user_id=(select auth.uid()) and provider='custom:naver')
  and (not exists(select 1 from public.kitsnode_email_profiles where user_id=(select auth.uid()))
   or (not exists(select 1 from auth.identities where user_id=(select auth.uid()) and provider='email')
       and exists(select 1 from public.kitsnode_email_profiles where user_id=(select auth.uid()) and contact_email is null))) end
$$;
create function public.kitsnode_complete_naver_profile_v2(p_expected_user uuid,p_username text,p_name text,p_phone text,p_company text,p_contact_email text,p_age_confirmed boolean,p_collection_consent boolean)
returns text language plpgsql security definer set search_path='' as $$
declare subject uuid:=(select auth.uid()); sid uuid; session_end timestamptz;
 u text:=nullif(lower(btrim(p_username)),''); n text:=btrim(p_name); p text:=regexp_replace(btrim(p_phone),'[ -]','','g'); c text:=nullif(btrim(coalesce(p_company,'')),''); e text:=lower(btrim(p_contact_email)); existing public.kitsnode_email_profiles%rowtype;
begin
 if subject is null or subject is distinct from p_expected_user or coalesce((select auth.jwt())->>'session_id','') !~* '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' then return 'verification_required'; end if;
 if (u is not null and u !~ '^[a-z0-9][a-z0-9_-]{3,19}$') or n is null or char_length(n) not between 1 and 100 or n ~ '[[:cntrl:]]' or p_phone is null or btrim(p_phone) !~ '^[0-9 -]+$' or p !~ '^01[016789][0-9]{7,8}$' or (c is not null and (char_length(c)>100 or c ~ '[[:cntrl:]]')) or e is null or length(e)>254 or e ~ '[[:space:][:cntrl:]]' or e !~ '^[^@]+@[^@]+[.][^@]+$' or p_age_confirmed is distinct from true or p_collection_consent is distinct from true then return 'invalid_input'; end if;
 sid:=((select auth.jwt())->>'session_id')::uuid;
 perform pg_advisory_xact_lock(hashtextextended(subject::text,0));
 if exists(select 1 from kitsnode_member_private.deletion_access_blocks where subject_id=subject) then return 'unavailable'; end if;
 select not_after into session_end from auth.sessions where id=sid and user_id=subject for share;
 if not found or (session_end is not null and session_end<=clock_timestamp()) then return 'verification_required'; end if;
 if not exists(select 1 from auth.identities where user_id=subject and provider='custom:naver') then return 'verification_required'; end if;
 perform 1 from public.kitsnode_member_consents where user_id=subject and (terms_version,privacy_version) in (('2026-11-14','2026-11-14-naver'),('2026-11-23','2026-11-23')) and accepted_at is not null for share;
 if not found then return 'consent_required'; end if;
 select * into existing from public.kitsnode_email_profiles where user_id=subject;
 if found then
  if existing.contact_email is not null or exists(select 1 from auth.identities where user_id=subject and provider='email') then return 'already_registered'; end if;
  update public.kitsnode_email_profiles set contact_email=e, naver_profile_consent_at=now() where user_id=subject and contact_email is null;
  return 'updated';
 end if;
 begin
  insert into public.kitsnode_email_profiles(user_id,username,name,phone,company,contact_email,naver_profile_consent_at) values(subject,u,n,p,c,e,now());
 exception when unique_violation then return 'username_taken'; end;
 return 'created';
end $$;
revoke all on function public.kitsnode_complete_naver_profile_v2(uuid,text,text,text,text,text,boolean,boolean) from public,anon;
grant execute on function public.kitsnode_complete_naver_profile_v2(uuid,text,text,text,text,text,boolean,boolean) to authenticated;
