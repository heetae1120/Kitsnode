-- REVIEW ONLY: apply solely after permissions-schema-review.sql in an isolated
-- advertiser-admin local test database. Never apply directly to production.
-- Customer ID locates an account candidate, and does not authorize access.
create table advertiser_admin_review.ad_connection_requests (
  id uuid primary key,
  company_id uuid not null references advertiser_admin_review.companies(id),
  requested_by uuid not null references auth.users(id),
  customer_id text not null check (customer_id ~ '^[0-9]{1,20}$'),
  status text not null check (status in ('pending','approved','rejected','revoked')),
  created_at timestamptz not null default clock_timestamp()
);
create unique index ad_connection_requests_pending_unique
  on advertiser_admin_review.ad_connection_requests(company_id,customer_id)
  where status = 'pending';
alter table advertiser_admin_review.ad_connection_requests enable row level security;
alter table advertiser_admin_review.ad_connection_requests force row level security;
revoke all on advertiser_admin_review.ad_connection_requests from public,anon,authenticated;
-- Trusted backend only. No approval workflow or permission grant is implemented.
