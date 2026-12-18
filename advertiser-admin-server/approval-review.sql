-- ISOLATED TEST ONLY. Apply after both review SQL files; never apply to production.
-- Reject ambiguous multi-company delegation until a deliberate policy exists.
create unique index ad_connections_one_company_per_source_review
  on advertiser_admin_review.ad_connections(source_system, external_connection_id)
  where approval_status='approved' and revoked_at is null;
create table advertiser_admin_review.ad_connection_approval_proofs (
  request_id uuid primary key references advertiser_admin_review.ad_connection_requests(id),
  mapping_id uuid unique not null references advertiser_admin_review.ad_connections(id),
  operator_id uuid not null references auth.users(id),
  evidence_ref text not null,
  source_revision bigint not null,
  source_connection_generation uuid not null,
  source_delegation_generation uuid not null,
  evidence_expires_at timestamptz not null,
  recorded_at timestamptz not null default clock_timestamp()
);
alter table advertiser_admin_review.ad_connection_approval_proofs enable row level security;
alter table advertiser_admin_review.ad_connection_approval_proofs force row level security;
revoke all on advertiser_admin_review.ad_connection_approval_proofs from public,anon,authenticated;
