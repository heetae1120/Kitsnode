#!/usr/bin/env bash
set -euo pipefail
root_dir=$(cd "$(dirname "$0")/.." && pwd)
tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/kits-signup-db.XXXXXX")
cleanup() { pg_ctl -D "$tmp_dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp_dir"; }
trap cleanup EXIT
initdb -D "$tmp_dir/data" --auth=trust --no-locale >/dev/null
pg_ctl -D "$tmp_dir/data" -l "$tmp_dir/server.log" -o "-k $tmp_dir -p 19476 -h ''" start >/dev/null
psql_cmd=(psql -X -v ON_ERROR_STOP=1 -h "$tmp_dir" -p 19476 postgres)
"${psql_cmd[@]}" >/dev/null <<'SQL'
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA kitsnode_member_private;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,not_after timestamptz);
CREATE TABLE auth.identities(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,provider text,identity_data jsonb);
CREATE TABLE kitsnode_member_private.deletion_access_blocks(subject_id uuid PRIMARY KEY);
CREATE TABLE public.kitsnode_member_consents(user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,terms_version text NOT NULL,privacy_version text NOT NULL,accepted_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,terms_version,privacy_version));
SQL
"${psql_cmd[@]}" -f "$root_dir/supabase/migrations/20261123064744_naver_agreement_evidence.sql" >/dev/null
"${psql_cmd[@]}" -f "$root_dir/tests/sql/naver-signup-consent-evidence-candidate.sql" >/dev/null
"${psql_cmd[@]}" >/dev/null <<'SQL'
INSERT INTO auth.users VALUES ('00000000-0000-4000-8000-000000000001');
INSERT INTO auth.sessions VALUES ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',NULL);
INSERT INTO auth.identities VALUES ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','custom:naver','{"sub":"naver-a"}');
INSERT INTO kitsnode_member_private.naver_agreement_versions VALUES
 ('app','terms','v1','kits_terms_0123456789abcdef01234567','2020-01-01'),
 ('app','privacy_ack','v1','kits_privacy_0123456789abcdef01234567','2020-01-01');
INSERT INTO kitsnode_member_private.naver_signup_extra_versions VALUES
 ('app','collection','v1','collection','2020-01-01'),('app','age','v1','age','2020-01-01');
DO $$ DECLARE u uuid:='00000000-0000-4000-8000-000000000001'; s uuid:='00000000-0000-4000-8000-000000000011';
 a jsonb:='[{"termCode":"kits_terms_0123456789abcdef01234567","agreeDate":"10:30:00.000 AM 01/03/2020"},{"termCode":"kits_privacy_0123456789abcdef01234567","agreeDate":"10:30:00.000 AM 01/03/2020"},{"termCode":"collection","agreeDate":"10:30:00.000 AM 01/03/2020"},{"termCode":"age","agreeDate":"10:30:00.000 AM 01/03/2020"}]'; BEGIN
 IF has_function_privilege('authenticated','public.kits_naver_signup_evidence_candidate(uuid,uuid,text,text,text,text,text,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'unexpected privilege'; END IF;
 IF public.kits_naver_signup_evidence_candidate(u,s,'wrong','v1','v1','v1','v1','app',a) THEN RAISE EXCEPTION 'wrong identity'; END IF;
 IF public.kits_naver_signup_evidence_candidate(u,s,'naver-a','v1','v1','v1','wrong','app',a) THEN RAISE EXCEPTION 'unmapped age'; END IF;
 IF public.kits_naver_signup_evidence_candidate(u,s,'naver-a','v1','v1','v1','v1','app',jsonb_set(a,'{3,termCode}','"collection"')) THEN RAISE EXCEPTION 'duplicate accepted'; END IF;
 IF EXISTS(SELECT 1 FROM public.kitsnode_member_consents) THEN RAISE EXCEPTION 'partial evidence saved'; END IF;
 IF NOT public.kits_naver_signup_evidence_candidate(u,s,'naver-a','v1','v1','v1','v1','app',a) THEN RAISE EXCEPTION 'valid rejected'; END IF;
 IF NOT EXISTS(SELECT 1 FROM kitsnode_member_private.naver_signup_extra_evidence WHERE user_id=u) THEN RAISE EXCEPTION 'evidence missing'; END IF;
 DELETE FROM auth.sessions WHERE id=s;
 IF public.kits_naver_signup_evidence_candidate(u,s,'naver-a','v1','v1','v1','v1','app',a) THEN RAISE EXCEPTION 'revoked session accepted'; END IF;
 DELETE FROM auth.users WHERE id=u;
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.naver_signup_extra_evidence) THEN RAISE EXCEPTION 'cascade failed'; END IF;
END $$;
SQL
printf '%s\n' 'Naver signup evidence: isolated database tests passed.'
