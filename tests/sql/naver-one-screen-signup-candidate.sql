-- The new Naver Plus terms are immutable per document. The function is called
-- only by a verified Edge Function; it never accepts requests from browsers.
CREATE TABLE kitsnode_member_private.naver_signup_decisions (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 client_id text NOT NULL,
 terms_version text NOT NULL,
 privacy_version text NOT NULL,
 contact_term_code text NOT NULL,
 age_term_code text NOT NULL,
 age_agree_date text NOT NULL,
 contact_agree_date text,
 checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE kitsnode_member_private.naver_signup_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_member_private.naver_signup_decisions FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.kits_naver_complete_one_screen(
 p_user uuid,p_session uuid,p_naver_subject text,p_client_id text,p_terms_version text,p_privacy_version text,
 p_base_agreements jsonb,p_age_date text,p_contact_date text,p_name text,p_phone text,p_contact_email text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n text:=nullif(btrim(p_name),''); p text:=nullif(btrim(p_phone),''); e text:=nullif(lower(btrim(p_contact_email)),'');
BEGIN
 IF p_client_id <> 'fC9cKxjnJrprEQ4rfhFg' OR p_terms_version <> '2026-11-23' OR p_privacy_version <> '2026-11-23'
  OR p_user IS NULL OR p_session IS NULL OR p_naver_subject IS NULL
  OR p_age_date IS NULL OR p_age_date !~ '^[0-9]{1,2}:[0-9]{2}:[0-9]{2}[.][0-9]{3} (AM|PM) [0-9]{2}/[0-9]{2}/[0-9]{4}$'
  OR (p_contact_date IS NOT NULL AND p_contact_date !~ '^[0-9]{1,2}:[0-9]{2}:[0-9]{2}[.][0-9]{3} (AM|PM) [0-9]{2}/[0-9]{2}/[0-9]{4}$')
  OR (n IS NOT NULL AND (char_length(n)>100 OR n ~ '[[:cntrl:]]'))
  OR (p IS NOT NULL AND p !~ '^01[016789][0-9]{7,8}$')
  OR (e IS NOT NULL AND (length(e)>254 OR e ~ '[[:space:][:cntrl:]]' OR e !~ '^[^@]+@[^@]+[.][^@]+$'))
  OR (p_contact_date IS NULL AND (n IS NOT NULL OR p IS NOT NULL OR e IS NOT NULL)) THEN RETURN false; END IF;
 -- This function atomically rechecks session, provider identity, deletion fence,
 -- and original versioned required terms before inserting their evidence.
 IF NOT public.kits_naver_agreement_record_candidate(p_user,p_session,p_naver_subject,p_terms_version,p_privacy_version,p_client_id,p_base_agreements) THEN RETURN false; END IF;
 INSERT INTO kitsnode_member_private.naver_signup_decisions(user_id,client_id,terms_version,privacy_version,contact_term_code,age_term_code,age_agree_date,contact_agree_date)
 VALUES(p_user,p_client_id,p_terms_version,p_privacy_version,'kits_member_contact_20261210','kits_age_20261210',p_age_date,p_contact_date)
 ON CONFLICT(user_id) DO UPDATE SET age_agree_date=excluded.age_agree_date,contact_agree_date=excluded.contact_agree_date,checked_at=now();
 INSERT INTO public.kitsnode_email_profiles(user_id,username,name,phone,contact_email,naver_profile_consent_at,naver_age_confirmed_at,naver_contact_decision_at,naver_contact_evidence_checked_at)
 VALUES(p_user,NULL,n,p,e,CASE WHEN p_contact_date IS NOT NULL THEN now() END,now(),CASE WHEN p_contact_date IS NOT NULL THEN now() END,now())
 ON CONFLICT(user_id) DO UPDATE SET
  naver_profile_consent_at=coalesce(public.kitsnode_email_profiles.naver_profile_consent_at,excluded.naver_profile_consent_at),
  naver_age_confirmed_at=coalesce(public.kitsnode_email_profiles.naver_age_confirmed_at,excluded.naver_age_confirmed_at),
  naver_contact_decision_at=coalesce(public.kitsnode_email_profiles.naver_contact_decision_at,excluded.naver_contact_decision_at),
  naver_contact_evidence_checked_at=now();
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.kits_naver_complete_one_screen(uuid,uuid,text,text,text,text,jsonb,text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.kits_naver_complete_one_screen(uuid,uuid,text,text,text,text,jsonb,text,text,text,text,text) TO service_role;
