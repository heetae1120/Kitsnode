-- A Naver member may omit any contact field. Existing email signup functions
-- retain their own stricter validation. Do not treat empty fields as verified.
ALTER TABLE public.kitsnode_email_profiles ALTER COLUMN name DROP NOT NULL;
ALTER TABLE public.kitsnode_email_profiles ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE public.kitsnode_email_profiles ADD COLUMN naver_age_confirmed_at timestamptz;
ALTER TABLE public.kitsnode_email_profiles ADD COLUMN naver_contact_decision_at timestamptz;
ALTER TABLE public.kitsnode_email_profiles ADD COLUMN naver_contact_evidence_checked_at timestamptz;

CREATE OR REPLACE FUNCTION public.kitsnode_my_naver_profile_pending()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN (SELECT auth.uid()) IS NULL THEN false ELSE
  EXISTS(SELECT 1 FROM auth.identities WHERE user_id=(SELECT auth.uid()) AND provider='custom:naver')
  AND NOT EXISTS(SELECT 1 FROM public.kitsnode_email_profiles
   WHERE user_id=(SELECT auth.uid()) AND (naver_profile_consent_at IS NOT NULL OR naver_contact_decision_at IS NOT NULL OR naver_contact_evidence_checked_at IS NOT NULL)) END
$$;

-- Creates the optional profile only after explicit collection and age checks.
-- The first-party consent UI supplies these confirmations; Naver's privacy
-- notice acknowledgement alone must never be treated as collection consent.
CREATE FUNCTION public.kitsnode_complete_naver_profile_v3(
 p_expected_user uuid,p_name text,p_phone text,p_contact_email text,
 p_age_confirmed boolean,p_collection_consent boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE subject uuid:=(SELECT auth.uid()); sid uuid; session_end timestamptz;
 n text:=nullif(btrim(p_name),''); raw_phone text:=nullif(btrim(p_phone),'');
 p text:=nullif(regexp_replace(btrim(p_phone),'[ -]','','g'),'');
 e text:=nullif(lower(btrim(p_contact_email)),'');
BEGIN
 IF subject IS NULL OR subject IS DISTINCT FROM p_expected_user OR coalesce((SELECT auth.jwt())->>'session_id','') !~* '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN RETURN 'verification_required'; END IF;
 IF (n IS NOT NULL AND (char_length(n)>100 OR n ~ '[[:cntrl:]]'))
  OR (raw_phone IS NOT NULL AND (raw_phone !~ '^[0-9 -]+$' OR p IS NULL OR p !~ '^01[016789][0-9]{7,8}$'))
  OR (e IS NOT NULL AND (length(e)>254 OR e ~ '[[:space:][:cntrl:]]' OR e !~ '^[^@]+@[^@]+[.][^@]+$'))
  OR p_age_confirmed IS DISTINCT FROM true OR p_collection_consent IS NULL
  OR (p_collection_consent IS FALSE AND (n IS NOT NULL OR p IS NOT NULL OR e IS NOT NULL)) THEN RETURN 'invalid_input'; END IF;
 sid:=((SELECT auth.jwt())->>'session_id')::uuid;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(subject::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=subject) THEN RETURN 'unavailable'; END IF;
 SELECT not_after INTO session_end FROM auth.sessions WHERE id=sid AND user_id=subject FOR SHARE;
 IF NOT FOUND OR (session_end IS NOT NULL AND session_end<=pg_catalog.clock_timestamp()) THEN RETURN 'verification_required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.identities WHERE user_id=subject AND provider='custom:naver') THEN RETURN 'verification_required'; END IF;
 PERFORM 1 FROM public.kitsnode_member_consents WHERE user_id=subject AND (terms_version,privacy_version) IN (('2026-11-14','2026-11-14-naver'),('2026-11-23','2026-11-23')) AND accepted_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RETURN 'consent_required'; END IF;
 INSERT INTO public.kitsnode_email_profiles(user_id,username,name,phone,contact_email,naver_profile_consent_at,naver_age_confirmed_at,naver_contact_decision_at)
 VALUES(subject,NULL,n,p,e,CASE WHEN p_collection_consent THEN pg_catalog.now() END,pg_catalog.now(),pg_catalog.now())
 ON CONFLICT(user_id) DO NOTHING;
 IF FOUND THEN RETURN 'created'; END IF;
 -- Preserve manually edited values and never overwrite existing contact data.
 UPDATE public.kitsnode_email_profiles SET naver_profile_consent_at=CASE WHEN p_collection_consent THEN coalesce(naver_profile_consent_at,pg_catalog.now()) ELSE naver_profile_consent_at END,
  naver_age_confirmed_at=coalesce(naver_age_confirmed_at,pg_catalog.now()),naver_contact_decision_at=pg_catalog.now()
 WHERE user_id=subject;
 RETURN 'updated';
END $$;
REVOKE ALL ON FUNCTION public.kitsnode_complete_naver_profile_v3(uuid,text,text,text,boolean,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kitsnode_complete_naver_profile_v3(uuid,text,text,text,boolean,boolean) TO authenticated;

-- Contact email is an unverified delivery address, never a login identity.
CREATE FUNCTION public.kitsnode_update_member_profile_v2(
 p_expected_user uuid,p_name text,p_phone text,p_company text,p_contact_email text,p_collection_consent boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE subject uuid:=(SELECT auth.uid()); sid uuid; session_end timestamptz;
 n text:=nullif(btrim(p_name),''); raw_phone text:=nullif(btrim(p_phone),'');
 p text:=nullif(regexp_replace(btrim(p_phone),'[ -]','','g'),'');
 c text:=nullif(btrim(p_company),''); e text:=nullif(lower(btrim(p_contact_email)),'');
BEGIN
 IF subject IS NULL OR subject IS DISTINCT FROM p_expected_user OR coalesce((SELECT auth.jwt())->>'session_id','') !~* '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN RETURN 'verification_required'; END IF;
 IF (n IS NOT NULL AND (char_length(n)>100 OR n ~ '[[:cntrl:]]'))
  OR (raw_phone IS NOT NULL AND (raw_phone !~ '^[0-9 -]+$' OR p IS NULL OR p !~ '^01[016789][0-9]{7,8}$'))
  OR (c IS NOT NULL AND (char_length(c)>100 OR c ~ '[[:cntrl:]]'))
  OR (e IS NOT NULL AND (length(e)>254 OR e ~ '[[:space:][:cntrl:]]' OR e !~ '^[^@]+@[^@]+[.][^@]+$')) THEN RETURN 'invalid_input'; END IF;
 sid:=((SELECT auth.jwt())->>'session_id')::uuid;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(subject::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=subject) THEN RETURN 'unavailable'; END IF;
 SELECT not_after INTO session_end FROM auth.sessions WHERE id=sid AND user_id=subject FOR SHARE;
 IF NOT FOUND OR (session_end IS NOT NULL AND session_end<=pg_catalog.clock_timestamp()) THEN RETURN 'verification_required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=subject AND email_confirmed_at IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM auth.identities WHERE user_id=subject AND provider='custom:naver') THEN RETURN 'verification_required'; END IF;
 -- Existing email-only profiles retain their required name and phone contract.
 IF NOT EXISTS(SELECT 1 FROM auth.identities WHERE user_id=subject AND provider='custom:naver')
  AND (n IS NULL OR p IS NULL) THEN RETURN 'invalid_input'; END IF;
 PERFORM 1 FROM public.kitsnode_member_consents WHERE user_id=subject AND (terms_version,privacy_version) IN (('2026-11-14','2026-11-14-naver'),('2026-11-23','2026-11-23')) AND accepted_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RETURN 'consent_required'; END IF;
 IF EXISTS(SELECT 1 FROM auth.identities WHERE user_id=subject AND provider='custom:naver')
  AND (n IS NOT NULL OR p IS NOT NULL OR e IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM public.kitsnode_email_profiles WHERE user_id=subject AND naver_profile_consent_at IS NOT NULL)
  AND p_collection_consent IS DISTINCT FROM true THEN RETURN 'collection_consent_required'; END IF;
 UPDATE public.kitsnode_email_profiles SET name=n,phone=p,company=c,contact_email=e,
  naver_profile_consent_at=CASE WHEN p_collection_consent IS TRUE AND EXISTS(SELECT 1 FROM auth.identities WHERE user_id=subject AND provider='custom:naver') THEN coalesce(naver_profile_consent_at,pg_catalog.now()) ELSE naver_profile_consent_at END
 WHERE user_id=subject;
 IF NOT FOUND THEN RETURN 'profile_missing'; END IF;
 RETURN 'updated';
END $$;
REVOKE ALL ON FUNCTION public.kitsnode_update_member_profile_v2(uuid,text,text,text,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kitsnode_update_member_profile_v2(uuid,text,text,text,text,boolean) TO authenticated;
