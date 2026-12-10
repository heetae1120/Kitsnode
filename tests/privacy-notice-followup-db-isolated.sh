#!/usr/bin/env bash
set -euo pipefail
root_dir=$(cd "$(dirname "$0")/.." && pwd)
tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/kits-profile-db.XXXXXX")
cleanup() { pg_ctl -D "$tmp_dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp_dir"; }
trap cleanup EXIT
initdb -D "$tmp_dir/data" --auth=trust --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$tmp_dir/data" -l "$tmp_dir/server.log" -o "-k $tmp_dir -p 19480 -h ''" start >/dev/null
psql_cmd=(psql -X -v ON_ERROR_STOP=1 -h "$tmp_dir" -p 19480 postgres)
"${psql_cmd[@]}" >/dev/null <<'SQL'
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA kitsnode_member_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT coalesce(nullif(current_setting('test.jwt',true),''),'{}')::jsonb $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email_confirmed_at timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,not_after timestamptz);
CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text);
CREATE TABLE kitsnode_member_private.deletion_access_blocks(subject_id uuid PRIMARY KEY);
CREATE TABLE public.kitsnode_member_consents(user_id uuid REFERENCES auth.users(id),terms_version text NOT NULL,privacy_version text NOT NULL,accepted_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.kitsnode_email_profiles(user_id uuid PRIMARY KEY REFERENCES auth.users(id),username text UNIQUE,name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 100),phone text NOT NULL CHECK(phone ~ '^01[016789][0-9]{7,8}$'),company text,contact_email text,naver_profile_consent_at timestamptz);
INSERT INTO auth.users VALUES ('00000000-0000-4000-8000-000000000001',NULL),('00000000-0000-4000-8000-000000000002',NULL);
INSERT INTO auth.sessions VALUES ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',NULL);
INSERT INTO auth.identities VALUES ('00000000-0000-4000-8000-000000000001','custom:naver');
INSERT INTO public.kitsnode_member_consents VALUES ('00000000-0000-4000-8000-000000000001','2026-11-23','2026-11-23',now());
SQL
"${psql_cmd[@]}" -f "$root_dir/tests/sql/privacy-notice-followup-candidate.sql" >/dev/null
"${psql_cmd[@]}" >/dev/null <<'SQL'
SELECT set_config('test.uid','00000000-0000-4000-8000-000000000001',false);
SELECT set_config('test.jwt','{"session_id":"00000000-0000-4000-8000-000000000011"}',false);
DO $$ DECLARE u uuid:='00000000-0000-4000-8000-000000000001'; BEGIN
 IF has_table_privilege('authenticated','kitsnode_member_private.privacy_notice_followup','INSERT') THEN RAISE EXCEPTION 'direct writes allowed'; END IF;
 IF NOT public.kitsnode_privacy_notice_followup_pending_candidate() THEN RAISE EXCEPTION 'old consent treated as newer'; END IF;
 IF public.kitsnode_acknowledge_privacy_notice_candidate(u,false)<>'invalid_input' THEN RAISE EXCEPTION 'unconfirmed notice accepted'; END IF;
 IF public.kitsnode_acknowledge_privacy_notice_candidate('00000000-0000-4000-8000-000000000002',true)<>'invalid_input' THEN RAISE EXCEPTION 'cross user write accepted'; END IF;
 IF public.kitsnode_acknowledge_privacy_notice_candidate(u,true)<>'acknowledged' THEN RAISE EXCEPTION 'acknowledgement rejected'; END IF;
 IF public.kitsnode_privacy_notice_followup_pending_candidate() THEN RAISE EXCEPTION 'ack not recorded'; END IF;
 IF (SELECT count(*) FROM public.kitsnode_member_consents WHERE user_id=u)<>1 OR EXISTS(SELECT 1 FROM public.kitsnode_member_consents WHERE user_id=u AND privacy_version='2026-12-10') THEN RAISE EXCEPTION 'changed old evidence'; END IF;
 IF public.kitsnode_acknowledge_privacy_notice_candidate(u,true)<>'acknowledged' OR (SELECT count(*) FROM kitsnode_member_private.privacy_notice_followup WHERE user_id=u)<>1 THEN RAISE EXCEPTION 'not idempotent'; END IF;
 DELETE FROM auth.sessions WHERE user_id=u;
 IF public.kitsnode_acknowledge_privacy_notice_candidate(u,true)<>'verification_required' THEN RAISE EXCEPTION 'revoked session accepted'; END IF;
 DELETE FROM public.kitsnode_member_consents WHERE user_id=u;
 DELETE FROM auth.identities WHERE user_id=u;
 DELETE FROM auth.users WHERE id=u;
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.privacy_notice_followup WHERE user_id=u) THEN RAISE EXCEPTION 'deletion did not cascade'; END IF;
END $$;
SQL
printf '%s\n' 'Separate privacy notice candidate tests passed.'
