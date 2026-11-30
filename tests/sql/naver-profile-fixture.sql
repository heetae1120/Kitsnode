create schema auth; create schema kitsnode_member_private;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.test_user',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('session_id',current_setting('request.test_session',true))$$;
create table auth.users(id uuid primary key);
create table auth.identities(user_id uuid references auth.users(id),provider text);
create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id),not_after timestamptz);
create table kitsnode_member_private.deletion_access_blocks(subject_id uuid primary key);
create table public.kitsnode_member_consents(user_id uuid,terms_version text,privacy_version text,accepted_at timestamptz);
create table public.kitsnode_email_profiles(user_id uuid primary key references auth.users(id),username text unique not null,name text not null,phone text not null,company text);
