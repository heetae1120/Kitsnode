-- Inert candidate: no codes are registered by this migration. An operator must
-- separately verify the exact document version and Naver termCode before use.
CREATE TABLE kitsnode_member_private.naver_signup_extra_versions (
 client_id text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('collection','age')),
 document_version text NOT NULL,
 term_code text NOT NULL CHECK (term_code ~ '^[A-Za-z0-9_-]{1,128}$'),
 effective_date date NOT NULL,
 PRIMARY KEY (client_id,kind,document_version),
 UNIQUE (client_id,term_code)
);
ALTER TABLE kitsnode_member_private.naver_signup_extra_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_member_private.naver_signup_extra_versions FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_naver_signup_extra_versions BEFORE UPDATE OR DELETE ON kitsnode_member_private.naver_signup_extra_versions
 FOR EACH ROW EXECUTE FUNCTION kitsnode_member_private.reject_naver_version_mutation();

CREATE TABLE kitsnode_member_private.naver_signup_extra_evidence (
 user_id uuid NOT NULL,
 terms_version text NOT NULL,
 privacy_version text NOT NULL,
 collection_version text NOT NULL,
 age_version text NOT NULL,
 client_id text NOT NULL,
 agreements jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id,terms_version,privacy_version,collection_version,age_version),
 FOREIGN KEY (user_id,terms_version,privacy_version)
  REFERENCES public.kitsnode_member_consents(user_id,terms_version,privacy_version) ON DELETE CASCADE
);
ALTER TABLE kitsnode_member_private.naver_signup_extra_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_member_private.naver_signup_extra_evidence FROM PUBLIC,anon,authenticated,service_role;

-- Only a trusted Edge Function that has checked the provider response can call
-- this function. It rechecks configured codes, identity and session in the
-- existing evidence transaction. All four codes must be distinct.
CREATE FUNCTION public.kits_naver_signup_evidence_candidate(
 p_user uuid,p_session uuid,p_naver_subject text,p_terms_version text,
 p_privacy_version text,p_collection_version text,p_age_version text,
 p_client_id text,p_agreements jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tc text; pc text; cc text; ac text; base_agreements jsonb; a jsonb;
BEGIN
 IF p_user IS NULL OR p_session IS NULL OR p_client_id IS NULL OR p_agreements IS NULL
  OR pg_catalog.jsonb_typeof(p_agreements)<>'array' OR pg_catalog.jsonb_array_length(p_agreements)<>4
  OR pg_catalog.length(p_agreements::text)>8000 THEN RETURN false; END IF;
 SELECT term_code INTO tc FROM kitsnode_member_private.naver_agreement_versions
  WHERE client_id=p_client_id AND kind='terms' AND document_version=p_terms_version AND effective_date<=(pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
 SELECT term_code INTO pc FROM kitsnode_member_private.naver_agreement_versions
  WHERE client_id=p_client_id AND kind='privacy_ack' AND document_version=p_privacy_version AND effective_date<=(pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
 SELECT term_code INTO cc FROM kitsnode_member_private.naver_signup_extra_versions
  WHERE client_id=p_client_id AND kind='collection' AND document_version=p_collection_version AND effective_date<=(pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
 SELECT term_code INTO ac FROM kitsnode_member_private.naver_signup_extra_versions
  WHERE client_id=p_client_id AND kind='age' AND document_version=p_age_version AND effective_date<=(pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
 IF tc IS NULL OR pc IS NULL OR cc IS NULL OR ac IS NULL OR
  (SELECT count(DISTINCT code) FROM pg_catalog.unnest(ARRAY[tc,pc,cc,ac]) code)<>4 THEN RETURN false; END IF;
 IF EXISTS (SELECT code FROM pg_catalog.unnest(ARRAY[tc,pc,cc,ac]) code
  WHERE (SELECT count(*) FROM pg_catalog.jsonb_array_elements(p_agreements) item WHERE item->>'termCode'=code)<>1)
 THEN RETURN false; END IF;
 FOREACH a IN ARRAY ARRAY[
  (SELECT x FROM pg_catalog.jsonb_array_elements(p_agreements) x WHERE x->>'termCode'=tc),
  (SELECT x FROM pg_catalog.jsonb_array_elements(p_agreements) x WHERE x->>'termCode'=pc),
  (SELECT x FROM pg_catalog.jsonb_array_elements(p_agreements) x WHERE x->>'termCode'=cc),
  (SELECT x FROM pg_catalog.jsonb_array_elements(p_agreements) x WHERE x->>'termCode'=ac)
 ] LOOP
  IF a IS NULL OR a->>'agreeDate' IS NULL OR a->>'agreeDate' !~ ' (AM|PM) [0-9]{2}/[0-9]{2}/[0-9]{4}$' THEN RETURN false; END IF;
 END LOOP;
 SELECT pg_catalog.jsonb_agg(x) INTO base_agreements FROM pg_catalog.jsonb_array_elements(p_agreements) x WHERE x->>'termCode' IN (tc,pc);
 IF NOT public.kits_naver_agreement_record_candidate(p_user,p_session,p_naver_subject,p_terms_version,p_privacy_version,p_client_id,base_agreements) THEN RETURN false; END IF;
 INSERT INTO kitsnode_member_private.naver_signup_extra_evidence(user_id,terms_version,privacy_version,collection_version,age_version,client_id,agreements)
 VALUES(p_user,p_terms_version,p_privacy_version,p_collection_version,p_age_version,p_client_id,p_agreements)
 ON CONFLICT (user_id,terms_version,privacy_version,collection_version,age_version)
 DO UPDATE SET client_id=EXCLUDED.client_id,agreements=EXCLUDED.agreements,recorded_at=pg_catalog.now();
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.kits_naver_signup_evidence_candidate(uuid,uuid,text,text,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.kits_naver_signup_evidence_candidate(uuid,uuid,text,text,text,text,text,text,jsonb) TO service_role;
