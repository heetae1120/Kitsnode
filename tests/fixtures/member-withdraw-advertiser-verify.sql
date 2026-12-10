BEGIN;
INSERT INTO auth.users(id,raw_app_meta_data) VALUES ('11111111-1111-4111-8111-111111111111','{}'),('22222222-2222-4222-8222-222222222222','{}'),('33333333-3333-4333-8333-333333333333','{"role":"admin"}');
INSERT INTO public.kitsnode_advertiser_profiles VALUES ('11111111-1111-4111-8111-111111111111','test'),('22222222-2222-4222-8222-222222222222','other');
INSERT INTO public.protected_service_records VALUES ('22222222-2222-4222-8222-222222222222');
DO $$ DECLARE result text; BEGIN
 result:=public.kits_customer_withdraw_direct('11111111-1111-4111-8111-111111111111', ARRAY['44444444-4444-4444-8444-444444444444']::uuid[]);
 IF result <> 'complete' OR EXISTS(SELECT 1 FROM auth.users WHERE id='11111111-1111-4111-8111-111111111111') OR EXISTS(SELECT 1 FROM public.kitsnode_advertiser_profiles WHERE user_id='11111111-1111-4111-8111-111111111111') THEN RAISE EXCEPTION 'advertiser_withdraw_failed'; END IF;
 result:=public.kits_customer_withdraw_direct('22222222-2222-4222-8222-222222222222', ARRAY['44444444-4444-4444-8444-444444444444']::uuid[]);
 IF result <> 'protected_reference' OR NOT EXISTS(SELECT 1 FROM public.kitsnode_advertiser_profiles WHERE user_id='22222222-2222-4222-8222-222222222222') THEN RAISE EXCEPTION 'protected_reference_failed'; END IF;
 result:=public.kits_customer_withdraw_direct('33333333-3333-4333-8333-333333333333', ARRAY['44444444-4444-4444-8444-444444444444']::uuid[]);
 IF result <> 'admin_protected' THEN RAISE EXCEPTION 'admin_protection_failed'; END IF;
END $$;
ROLLBACK;
