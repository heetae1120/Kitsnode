DO $$
DECLARE u uuid:='11111111-1111-4111-8111-111111111111'; v uuid:='22222222-2222-4222-8222-222222222222'; sess uuid:='33333333-3333-4333-8333-333333333333'; got jsonb;
BEGIN
 IF has_function_privilege('anon','public.kits_autobid_live_consent_list_candidate(uuid,uuid)','execute') OR has_function_privilege('authenticated','public.kits_autobid_live_consent_list_candidate(uuid,uuid)','execute') OR NOT has_function_privilege('service_role','public.kits_autobid_live_consent_list_candidate(uuid,uuid)','execute') THEN RAISE EXCEPTION 'bad_privileges'; END IF;
 INSERT INTO auth.users(id,aud) VALUES(u,'authenticated'),(v,'authenticated'); INSERT INTO auth.sessions(id,user_id) VALUES(sess,u);
 got:=public.kits_autobid_live_consent_list_candidate(u,sess);
 IF got IS DISTINCT FROM '{"ok":true,"mode":"draft_only","execution":"disabled","scopes":[]}'::jsonb THEN RAISE EXCEPTION 'not_empty'; END IF;
 IF public.kits_autobid_live_consent_list_candidate(v,sess) IS NOT NULL THEN RAISE EXCEPTION 'foreign_session'; END IF;
 UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=sess;
 IF public.kits_autobid_live_consent_list_candidate(u,sess) IS NOT NULL THEN RAISE EXCEPTION 'expired_session'; END IF;
 UPDATE auth.sessions SET not_after=NULL WHERE id=sess;
 INSERT INTO kitsnode_member_private.deletion_access_blocks(subject_id,request_id) VALUES(u,gen_random_uuid());
 IF public.kits_autobid_live_consent_list_candidate(u,sess) IS NOT NULL THEN RAISE EXCEPTION 'deleting_member'; END IF;
 DELETE FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=u;
 DELETE FROM auth.sessions WHERE id=sess;
 IF public.kits_autobid_live_consent_list_candidate(u,sess) IS NOT NULL THEN RAISE EXCEPTION 'deleted_session'; END IF;
END $$;
