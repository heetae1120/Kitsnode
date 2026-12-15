-- Run once in the same Supabase project as the existing admin.
create table if not exists public.starter_market (
  id uuid primary key default gen_random_uuid(),
  approved_at timestamptz not null default now(),
  approved_by uuid not null,
  source text not null,
  grant_hash text not null,
  terms text[] not null,
  cohort text not null,
  device text not null check (device in ('pc','mobile')),
  observed_at timestamptz not null,
  expires_at timestamptz not null,
  version text not null,
  original jsonb not null,
  summary jsonb not null,
  unique (source,cohort,device,observed_at,version)
);
alter table public.starter_market enable row level security;
revoke all on public.starter_market from public, anon, authenticated;
grant select, insert on public.starter_market to service_role;

-- Return at most the latest usable approval and newest date per cohort.
create or replace function public.starter_lookup(q text, grants_allowed text[])
returns table(cohort text, summary jsonb, latest timestamptz)
language sql stable security invoker set search_path = '' as $$
  with candidates as (
    select s.cohort,s.summary,s.observed_at,s.approved_at,s.expires_at,
      max(s.observed_at) over(partition by s.cohort) as latest
    from public.starter_market s
    where grant_hash=any(grants_allowed) and s.observed_at<=now()
      and exists(select 1 from unnest(s.terms) term where strpos(q,term)>0)
  )
  select distinct on (c.cohort) c.cohort,c.summary,c.latest
  from candidates c order by c.cohort,(c.expires_at>now()) desc,c.observed_at desc,c.approved_at desc;
$$;
revoke all on function public.starter_lookup(text,text[]) from public,anon,authenticated;
grant execute on function public.starter_lookup(text,text[]) to service_role;
