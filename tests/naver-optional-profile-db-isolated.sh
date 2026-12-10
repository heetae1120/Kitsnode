#!/usr/bin/env bash
set -euo pipefail
root_dir=$(cd "$(dirname "$0")/.." && pwd)
tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/kits-profile-db.XXXXXX")
cleanup() { pg_ctl -D "$tmp_dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp_dir"; }
trap cleanup EXIT
initdb -D "$tmp_dir/data" --auth=trust --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$tmp_dir/data" -l "$tmp_dir/server.log" -o "-k $tmp_dir -p 19477 -h ''" start >/dev/null
psql_cmd=(psql -X -v ON_ERROR_STOP=1 -h "$tmp_dir" -p 19477 postgres)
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
"${psql_cmd[@]}" -f "$root_dir/supabase/migrations/20261210023128_naver_optional_member_profile.sql" >/dev/null
"${psql_cmd[@]}" >/dev/null <<'SQL'
SELECT set_config('test.uid','00000000-0000-4000-8000-000000000001',false);
SELECT set_config('test.jwt','{"session_id":"00000000-0000-4000-8000-000000000011"}',false);
DO $$ DECLARE u uuid:='00000000-0000-4000-8000-000000000001'; BEGIN
 IF NOT public.kitsnode_my_naver_profile_pending() THEN RAISE EXCEPTION 'new profile not pending'; END IF;
 INSERT INTO public.kitsnode_email_profiles(user_id,username,name,phone) VALUES(u,'legacy','Legacy','01012345678');
 IF NOT public.kitsnode_my_naver_profile_pending() THEN RAISE EXCEPTION 'legacy row without collection evidence bypassed gate'; END IF;
 DELETE FROM public.kitsnode_email_profiles WHERE user_id=u;
 IF public.kitsnode_complete_naver_profile_v3(u,'홍길동','','',true,false)<>'invalid_input' THEN RAISE EXCEPTION 'unconsented data accepted'; END IF;
 IF public.kitsnode_complete_naver_profile_v3(u,'','','',true,false)<>'created' THEN RAISE EXCEPTION 'declining consent should allow signup'; END IF;
 IF public.kitsnode_my_naver_profile_pending() THEN RAISE EXCEPTION 'declined contact pending'; END IF;
 IF public.kitsnode_update_member_profile_v2(u,'홍길동','','','',false)<>'collection_consent_required' THEN RAISE EXCEPTION 'unconsented edit accepted'; END IF;
 DELETE FROM public.kitsnode_email_profiles WHERE user_id=u;
 IF public.kitsnode_complete_naver_profile_v3(u,'','','',false,true)<>'invalid_input' THEN RAISE EXCEPTION 'age omitted'; END IF;
 IF public.kitsnode_complete_naver_profile_v3('00000000-0000-4000-8000-000000000002','','','',true,true)<>'verification_required' THEN RAISE EXCEPTION 'cross user accepted'; END IF;
 IF public.kitsnode_complete_naver_profile_v3(u,'','','',true,true)<>'created' THEN RAISE EXCEPTION 'empty profile rejected'; END IF;
 IF public.kitsnode_my_naver_profile_pending() THEN RAISE EXCEPTION 'empty profile incorrectly pending'; END IF;
 IF public.kitsnode_update_member_profile_v2(u,'홍길동','01012345678','','test@example.test',true)<>'updated' THEN RAISE EXCEPTION 'edit failed: %',public.kitsnode_update_member_profile_v2(u,'홍길동','01012345678','','test@example.test',true); END IF;
 IF public.kitsnode_complete_naver_profile_v3(u,'New name','01098765432','other@example.test',true,true)<>'updated' THEN RAISE EXCEPTION 'repeat failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.kitsnode_email_profiles WHERE user_id=u AND name='홍길동' AND phone='01012345678' AND contact_email='test@example.test') THEN RAISE EXCEPTION 'manual profile overwritten'; END IF;
 IF public.kitsnode_update_member_profile_v2(u,'','wrong','','',false)<>'invalid_input' THEN RAISE EXCEPTION 'invalid phone accepted'; END IF;
 IF public.kitsnode_update_member_profile_v2(u,'','---','','',false)<>'invalid_input' THEN RAISE EXCEPTION 'empty phone formatting accepted'; END IF;
 IF public.kitsnode_update_member_profile_v2(u,'','','','',false)<>'updated' THEN RAISE EXCEPTION 'clear optional fields failed'; END IF;
 DELETE FROM auth.sessions WHERE user_id=u;
 IF public.kitsnode_update_member_profile_v2(u,'','','','',false)<>'verification_required' THEN RAISE EXCEPTION 'revoked session accepted'; END IF;
END $$;
UPDATE auth.users SET email_confirmed_at=now() WHERE id='00000000-0000-4000-8000-000000000002';
INSERT INTO auth.sessions VALUES ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000002',NULL);
INSERT INTO auth.identities VALUES ('00000000-0000-4000-8000-000000000002','email');
INSERT INTO public.kitsnode_member_consents VALUES ('00000000-0000-4000-8000-000000000002','2026-11-23','2026-11-23',now());
INSERT INTO public.kitsnode_email_profiles(user_id,username,name,phone) VALUES ('00000000-0000-4000-8000-000000000002','tester','Test','01012345678');
SELECT set_config('test.uid','00000000-0000-4000-8000-000000000002',false);
SELECT set_config('test.jwt','{"session_id":"00000000-0000-4000-8000-000000000012"}',false);
DO $$ BEGIN
 IF public.kitsnode_update_member_profile_v2('00000000-0000-4000-8000-000000000002','','','','',false)<>'invalid_input' THEN RAISE EXCEPTION 'email required fields relaxed'; END IF;
 IF public.kitsnode_update_member_profile_v2('00000000-0000-4000-8000-000000000002','Test','01012345678','','',false)<>'updated' THEN RAISE EXCEPTION 'email profile update failed'; END IF;
END $$;
SQL
printf '%s\n' 'Optional Naver profile: isolated database tests passed.'
