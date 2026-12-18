-- REVIEW CANDIDATE ONLY. DO NOT RUN IN PRODUCTION OR SUPABASE MIGRATIONS.
-- Install only in an isolated local test DB; production shares Kitsnode Auth.
-- That project's gateway must verify JWT issuer, audience and signature; auth.uid()
-- alone does not prove a token was issued by the intended project. Never point this
-- at any production project. Shared Auth identity is not company authorization.
-- This creates READ-ONLY policies. No browser writes, onboarding, invitations,
-- verified ad mapping, audit writes or service endpoints are implemented here.
-- Trusted server procedures require independent authorization, transactions,
-- audit, membership/role recheck, last-owner protection and additional review.

create schema advertiser_admin_review;
revoke all on schema advertiser_admin_review from public, anon, authenticated;
grant usage on schema advertiser_admin_review to authenticated;

create table advertiser_admin_review.companies (
  id uuid primary key,
  name text not null check (length(trim(name)) between 1 and 100),
  status text not null check (status in ('active', 'suspended'))
);
create table advertiser_admin_review.memberships (
  company_id uuid not null references advertiser_admin_review.companies(id),
  -- Local Auth model; production intends the existing shared Kitsnode auth.users.
  user_id uuid not null references auth.users(id),
  role text not null check (role in ('owner', 'ads', 'inventory', 'viewer')),
  status text not null check (status in ('active', 'suspended', 'removed')),
  can_read_ads boolean not null default false,
  can_read_inventory boolean not null default false,
  can_edit_inventory boolean not null default false,
  can_edit_shared_calendar boolean not null default false,
  primary key (company_id, user_id),
  check (not can_edit_inventory or can_read_inventory)
);
create index advertiser_admin_review_memberships_user_idx
  on advertiser_admin_review.memberships(user_id, company_id)
  where status = 'active';

-- A mapping is usable only if the trusted approval workflow verified ownership
-- or delegation AND the remote connection is still authorized. Customer ID is
-- lookup data only, never proof. Remote UUID is opaque and is NOT a cross-DB FK.
create table advertiser_admin_review.ad_connections (
  id uuid primary key,
  company_id uuid not null references advertiser_admin_review.companies(id),
  source_system text not null check (source_system = 'autobid'),
  external_connection_id uuid not null,
  approval_status text not null check (approval_status in ('pending', 'approved', 'rejected', 'revoked')),
  verified_at timestamptz,
  approved_by uuid references auth.users(id),
  revoked_at timestamptz,
  unique (company_id, source_system, external_connection_id),
  check (approval_status <> 'approved' or (verified_at is not null and approved_by is not null and revoked_at is null))
);
-- Cross-company exclusivity/delegation policy is UNDECIDED; no automatic linking.

-- Invite secrets and audit details are deliberately inaccessible to browser roles.
-- Only a vetted, transactional backend may manage these records; NOT IMPLEMENTED.
create table advertiser_admin_review.invitations (
  id uuid primary key,
  company_id uuid not null references advertiser_admin_review.companies(id),
  email text not null,
  proposed_role text not null check (proposed_role in ('owner','ads','inventory','viewer')),
  token_hash bytea not null check (octet_length(token_hash) = 32),
  invited_by uuid not null references auth.users(id),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  revoked_at timestamptz
);
create table advertiser_admin_review.audit_events (
  id uuid primary key,
  company_id uuid not null references advertiser_admin_review.companies(id),
  actor_user_id uuid references auth.users(id),
  action text not null,
  outcome text not null,
  occurred_at timestamptz not null default now()
);

alter table advertiser_admin_review.companies enable row level security;
alter table advertiser_admin_review.companies force row level security;
alter table advertiser_admin_review.memberships enable row level security;
alter table advertiser_admin_review.memberships force row level security;
alter table advertiser_admin_review.ad_connections enable row level security;
alter table advertiser_admin_review.ad_connections force row level security;
alter table advertiser_admin_review.invitations enable row level security;
alter table advertiser_admin_review.invitations force row level security;
alter table advertiser_admin_review.audit_events enable row level security;
alter table advertiser_admin_review.audit_events force row level security;

revoke all on all tables in schema advertiser_admin_review from public, anon, authenticated;
grant select on advertiser_admin_review.companies, advertiser_admin_review.memberships, advertiser_admin_review.ad_connections to authenticated;
-- Membership must never recursively depend on company/connection policies.
create policy own_active_membership on advertiser_admin_review.memberships
  for select to authenticated using (user_id = (select auth.uid()) and status = 'active');
create policy member_company_read on advertiser_admin_review.companies
  for select to authenticated using (
    status = 'active' and exists (
      select 1 from advertiser_admin_review.memberships m
      where m.company_id = companies.id and m.user_id = (select auth.uid()) and m.status = 'active'
    )
  );
create policy permitted_connection_read on advertiser_admin_review.ad_connections
  for select to authenticated using (
    approval_status = 'approved' and revoked_at is null and exists (
      select 1 from advertiser_admin_review.memberships m
      join advertiser_admin_review.companies c on c.id = m.company_id and c.status = 'active'
      where m.company_id = ad_connections.company_id and m.user_id = (select auth.uid())
        and m.status = 'active' and (m.role = 'owner' or m.can_read_ads)
    )
  );
-- No policies/grants for browser writes, invitations or audit logs: fail closed.
-- Fetching metrics still requires a trusted server to recheck membership, mapping,
-- remote connection state and ownership evidence; the mapping is not authorization
-- to bypass source-system restrictions or service_role's RLS bypass.
