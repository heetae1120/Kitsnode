#!/usr/bin/env bash
set -euo pipefail
root_dir=$(cd "$(dirname "$0")/.." && pwd)
tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/kits-profile-db.XXXXXX")
cleanup() { pg_ctl -D "$tmp_dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp_dir"; }
trap cleanup EXIT
initdb -D "$tmp_dir/data" --auth=trust --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$tmp_dir/data" -l "$tmp_dir/server.log" -o "-k $tmp_dir -p 19479 -h ''" start >/dev/null
psql_cmd=(psql -X -v ON_ERROR_STOP=1 -h "$tmp_dir" -p 19479 postgres)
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
ALTER TABLE auth.identities ADD COLUMN id uuid;
ALTER TABLE auth.identities ADD COLUMN identity_data jsonb;
UPDATE auth.identities SET id='00000000-0000-4000-8000-000000000021', identity_data='{"sub":"subject"}';
ALTER TABLE public.kitsnode_member_consents ADD PRIMARY KEY(user_id,terms_version,privacy_version);
SQL
"${psql_cmd[@]}" -f "$root_dir/supabase/migrations/20261123064744_naver_agreement_evidence.sql" >/dev/null
"${psql_cmd[@]}" -f "$root_dir/supabase/migrations/20261123064750_naver_agreement_mapping.sql" >/dev/null
"${psql_cmd[@]}" -f "$root_dir/tests/sql/naver-one-screen-signup-candidate.sql" >/dev/null
"${psql_cmd[@]}" >/dev/null <<'SQL'
DO $$ DECLARE u uuid:='00000000-0000-4000-8000-000000000001'; s uuid:='00000000-0000-4000-8000-000000000011'; args jsonb:='[{"termCode":"kits_terms_174ef0291b6cbedf2a0f5d38","agreeDate":"10:30:00.000 AM 12/10/2026"},{"termCode":"kits_privacy_1c353080eb8976c31e6c675c","agreeDate":"10:30:00.000 AM 12/10/2026"}]'; dt text:='10:30:00.000 AM 12/10/2026'; BEGIN
 IF public.kits_naver_complete_one_screen(u,s,'subject','fC9cKxjnJrprEQ4rfhFg','2026-11-23','2026-11-23',args,dt,NULL,'Name','','') THEN RAISE EXCEPTION 'stored without contact consent'; END IF;
 IF EXISTS(SELECT FROM kitsnode_member_private.naver_signup_decisions) OR EXISTS(SELECT FROM public.kitsnode_email_profiles) THEN RAISE EXCEPTION 'partial write'; END IF;
 IF NOT public.kits_naver_complete_one_screen(u,s,'subject','fC9cKxjnJrprEQ4rfhFg','2026-11-23','2026-11-23',args,dt,NULL,'','','') THEN RAISE EXCEPTION 'declined signup failed'; END IF;
 IF NOT EXISTS(SELECT FROM public.kitsnode_email_profiles WHERE user_id=u AND name IS NULL AND phone IS NULL AND contact_email IS NULL AND naver_profile_consent_at IS NULL AND naver_contact_decision_at IS NULL AND naver_contact_evidence_checked_at IS NOT NULL) THEN RAISE EXCEPTION 'decline mishandled'; END IF;
 IF NOT public.kits_naver_complete_one_screen(u,s,'subject','fC9cKxjnJrprEQ4rfhFg','2026-11-23','2026-11-23',args,dt,dt,'Name','01012345678','test@example.test') THEN RAISE EXCEPTION 'consent signup failed'; END IF;
 UPDATE public.kitsnode_email_profiles SET name='Edited',phone=NULL,contact_email=NULL WHERE user_id=u;
 IF NOT public.kits_naver_complete_one_screen(u,s,'subject','fC9cKxjnJrprEQ4rfhFg','2026-11-23','2026-11-23',args,dt,dt,'Naver','01012345678','test@example.test') THEN RAISE EXCEPTION 'repeat failed'; END IF;
 IF NOT EXISTS(SELECT FROM public.kitsnode_email_profiles WHERE user_id=u AND name='Edited' AND phone IS NULL AND contact_email IS NULL) THEN RAISE EXCEPTION 'overwrote manual edit'; END IF;
 DELETE FROM auth.sessions WHERE id=s;
 IF public.kits_naver_complete_one_screen(u,s,'subject','fC9cKxjnJrprEQ4rfhFg','2026-11-23','2026-11-23',args,dt,dt,'Naver','','') THEN RAISE EXCEPTION 'revoked session accepted'; END IF;
END $$;
SQL
# Withdrawal obtains the same advisory lock before the signup transaction.
# Once the block commits, the signup must observe it and make no writes.
"${psql_cmd[@]}" >/dev/null <<'SQL'
INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000003');
INSERT INTO auth.sessions(id,user_id) VALUES('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000003');
INSERT INTO auth.identities(user_id,provider,id,identity_data) VALUES('00000000-0000-4000-8000-000000000003','custom:naver','00000000-0000-4000-8000-000000000023','{"sub":"subject-b"}');
SQL
"${psql_cmd[@]}" >/dev/null <<'SQL' &
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('00000000-0000-4000-8000-000000000003',0));
INSERT INTO kitsnode_member_private.deletion_access_blocks VALUES('00000000-0000-4000-8000-000000000003');
SELECT pg_sleep(1);
COMMIT;
SQL
withdraw_pid=$!
sleep 0.2
"${psql_cmd[@]}" >/dev/null <<'SQL'
DO $$ DECLARE ok boolean; BEGIN
 SELECT public.kits_naver_complete_one_screen('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000013','subject-b','fC9cKxjnJrprEQ4rfhFg','2026-11-23','2026-11-23','[{"termCode":"kits_terms_174ef0291b6cbedf2a0f5d38","agreeDate":"10:30:00.000 AM 12/10/2026"},{"termCode":"kits_privacy_1c353080eb8976c31e6c675c","agreeDate":"10:30:00.000 AM 12/10/2026"}]','10:30:00.000 AM 12/10/2026',NULL,'','','') INTO ok;
 IF ok THEN RAISE EXCEPTION 'withdrawal fence bypassed'; END IF;
 IF EXISTS(SELECT FROM public.kitsnode_email_profiles WHERE user_id='00000000-0000-4000-8000-000000000003') OR EXISTS(SELECT FROM kitsnode_member_private.naver_signup_decisions WHERE user_id='00000000-0000-4000-8000-000000000003') OR EXISTS(SELECT FROM public.kitsnode_member_consents WHERE user_id='00000000-0000-4000-8000-000000000003') THEN RAISE EXCEPTION 'withdrawal race persisted data'; END IF;
END $$;
SQL
wait "$withdraw_pid"
printf '%s\n' 'Naver one-screen atomic database tests passed.'
