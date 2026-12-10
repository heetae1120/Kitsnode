CREATE SCHEMA auth;
CREATE SCHEMA kitsnode_member_private;
CREATE TABLE auth.users (id uuid primary key, raw_app_meta_data jsonb default '{}'::jsonb);
CREATE TABLE kitsnode_member_private.deletion_access_blocks (subject_id uuid, request_id uuid);
CREATE TABLE public.kitsnode_advertiser_profiles (user_id uuid primary key references auth.users(id) on delete cascade, advertiser_name text);
CREATE TABLE public.protected_service_records (user_id uuid references auth.users(id) on delete cascade);
CREATE FUNCTION public.kits_member_deletion_step(text,uuid,uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'reserved'::text $$;
CREATE FUNCTION kitsnode_member_private.cleanup_customer_ads_direct(uuid,uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'cleaned'::text $$;
