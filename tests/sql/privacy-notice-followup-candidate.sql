-- Disabled candidate: a privacy notice acknowledgement is separate from
-- terms acceptance and from contact-information collection consent.
CREATE TABLE kitsnode_member_private.privacy_notice_followup (
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 version text NOT NULL CHECK(version='2026-12-10'),
 acknowledged_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,version)
);
ALTER TABLE kitsnode_member_private.privacy_notice_followup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_member_private.privacy_notice_followup FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.kitsnode_acknowledge_privacy_notice_candidate(p_expected_user uuid,p_acknowledged boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE subject uuid:=(SELECT auth.uid()); sid uuid;
BEGIN
 IF subject IS NULL OR subject IS DISTINCT FROM p_expected_user OR p_acknowledged IS DISTINCT FROM true
  OR coalesce((SELECT auth.jwt())->>'session_id','') !~* '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN RETURN 'invalid_input'; END IF;
 sid:=((SELECT auth.jwt())->>'session_id')::uuid;
 PERFORM 1 FROM auth.users WHERE id=subject FOR SHARE;
 IF NOT FOUND THEN RETURN 'verification_required'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(subject::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=subject) THEN RETURN 'verification_required'; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=sid AND user_id=subject AND (not_after IS NULL OR not_after>pg_catalog.clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RETURN 'verification_required'; END IF;
 -- The existing consent is only checked for membership; it is never modified,
 -- copied, or treated as agreement to this newer privacy notice.
 PERFORM 1 FROM public.kitsnode_member_consents WHERE user_id=subject AND accepted_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RETURN 'membership_required'; END IF;
 INSERT INTO kitsnode_member_private.privacy_notice_followup(user_id,version) VALUES(subject,'2026-12-10') ON CONFLICT DO NOTHING;
 RETURN 'acknowledged';
END $$;
REVOKE ALL ON FUNCTION public.kitsnode_acknowledge_privacy_notice_candidate(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kitsnode_acknowledge_privacy_notice_candidate(uuid,boolean) TO authenticated;

CREATE FUNCTION public.kitsnode_privacy_notice_followup_pending_candidate()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN (SELECT auth.uid()) IS NULL THEN false ELSE NOT EXISTS(
  SELECT 1 FROM kitsnode_member_private.privacy_notice_followup WHERE user_id=(SELECT auth.uid()) AND version='2026-12-10'
 ) END
$$;
REVOKE ALL ON FUNCTION public.kitsnode_privacy_notice_followup_pending_candidate() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kitsnode_privacy_notice_followup_pending_candidate() TO authenticated;
