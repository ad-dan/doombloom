-- DoomOrBloom Resolver Reputation & Authority Tracking Migration
-- Run this once in your Supabase Dashboard -> SQL Editor (after 20261207_solana_pm_amm_social.sql).

-- 1. Track on-chain market creator/resolver authority on sol_markets
alter table sol_markets
  add column if not exists creator_authority text;

create index if not exists idx_sol_markets_creator_authority
  on sol_markets (creator_authority)
  where creator_authority is not null;

-- 2. Store computed resolver reputation per on-chain pm-AMM authority pubkey
create table if not exists sol_resolver_reputation (
  authority_pubkey text primary key,
  tier text not null default 'UNTRUSTED'
    check (tier in ('SELF', 'VERIFIED', 'SCORED', 'UNTRUSTED', 'BLOCKED')),
  trust_score numeric not null default 0,
  total_markets integer not null default 0,
  expired_markets integer not null default 0,
  resolved_markets integer not null default 0,
  abandoned_markets integer not null default 0,
  active_markets integer not null default 0,
  oracle_checked_markets integer not null default 0,
  oracle_mismatches integer not null default 0,
  avg_resolve_delay_secs integer,
  total_active_liquidity_usdc numeric not null default 0,
  last_audited_at timestamptz not null default now(),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sol_resolver_reputation_tier_score
  on sol_resolver_reputation (tier, trust_score desc);

-- 3. Public read RLS for UI + Realtime (writes restricted to service_role)
alter table sol_resolver_reputation enable row level security;

drop policy if exists "Public read sol_resolver_reputation" on sol_resolver_reputation;
create policy "Public read sol_resolver_reputation"
  on sol_resolver_reputation for select
  using (true);

-- 4. Enable Supabase Realtime on sol_resolver_reputation
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'sol_resolver_reputation'
  ) then
    alter publication supabase_realtime add table sol_resolver_reputation;
  end if;
end $$;
