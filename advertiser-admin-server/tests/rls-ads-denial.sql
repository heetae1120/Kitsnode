-- Run only against a disposable local DB after permissions-schema-review.sql.
-- Effective privileges include privileges inherited from PUBLIC or other roles.
DO $$
BEGIN
  IF has_table_privilege('anon', 'advertiser_admin_review.ad_connections', 'SELECT')
     OR has_table_privilege('authenticated', 'advertiser_admin_review.ad_connections', 'SELECT') THEN
    RAISE EXCEPTION 'Browser roles must not read advertising connection metadata directly';
  END IF;
  IF NOT has_table_privilege('authenticated', 'advertiser_admin_review.companies', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'advertiser_admin_review.memberships', 'SELECT') THEN
    RAISE EXCEPTION 'Expected the independently RLS-protected company/member reads to remain available';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'advertiser_admin_review'
      AND tablename = 'ad_connections'
      AND ('authenticated' = ANY(roles) OR 'anon' = ANY(roles) OR 'public' = ANY(roles))
  ) THEN
    RAISE EXCEPTION 'Browser roles must not have an advertising connection policy';
  END IF;
END $$;
