-- DoomOrBloom Stan (Topic-Scoped pm-AMM Liquidity Providers) Migration
-- Run in Supabase Dashboard -> SQL Editor after 20261207_solana_pm_amm_social.sql.

-- 1. Tag sol_markets with an optional normalized topic for fast topic-LP rollups
alter table sol_markets
  add column if not exists topic text;

create index if not exists idx_sol_markets_topic
  on sol_markets (topic)
  where topic is not null;

-- 2. Stan LP positions (per wallet, topic, and Devnet pm-AMM market)
create table if not exists sol_stan_positions (
  id uuid primary key default gen_random_uuid(),
  wallet_address text not null,
  topic text not null,
  market_id_hex text not null,
  market_pda text not null,
  question text not null,
  lp_pda text not null,
  lp_shares numeric not null default 0,
  deposited_usdc numeric not null default 0,
  accrued_fee_usdc numeric not null default 0,
  claimed_fee_usdc numeric not null default 0,
  is_seeder boolean not null default false,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'EXITED')),
  deposit_tx_sig text,
  claim_tx_sig text,
  exit_tx_sig text,
  exited_usdc numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sol_stan_positions_wallet
  on sol_stan_positions (wallet_address, status, created_at desc);

create index if not exists idx_sol_stan_positions_topic
  on sol_stan_positions (topic, status);

create index if not exists idx_sol_stan_positions_market
  on sol_stan_positions (market_pda, status);

-- 3. Stan swap-fee accrual ledger (tracks 1% creatorUsdc fees distributed pro-rata to Stans)
create table if not exists sol_stan_fee_events (
  id uuid primary key default gen_random_uuid(),
  market_pda text not null,
  market_id_hex text not null,
  topic text,
  trade_tx_sig text not null,
  trade_action text not null,
  swap_volume_usdc numeric not null,
  creator_fee_usdc numeric not null,
  distributed_to_stans_usdc numeric not null default 0,
  stan_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_sol_stan_fee_events_market
  on sol_stan_fee_events (market_pda, created_at desc);

create index if not exists idx_sol_stan_fee_events_topic
  on sol_stan_fee_events (topic, created_at desc)
  where topic is not null;

-- 4. RLS public read for UI + Realtime (writes via service_role on backend)
alter table sol_stan_positions enable row level security;
alter table sol_stan_fee_events enable row level security;

drop policy if exists "Public read sol_stan_positions" on sol_stan_positions;
create policy "Public read sol_stan_positions"
  on sol_stan_positions for select
  using (true);

drop policy if exists "Public read sol_stan_fee_events" on sol_stan_fee_events;
create policy "Public read sol_stan_fee_events"
  on sol_stan_fee_events for select
  using (true);

-- 5. Enable Supabase Realtime on Stan tables
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'sol_stan_positions'
  ) then
    alter publication supabase_realtime add table sol_stan_positions;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'sol_stan_fee_events'
  ) then
    alter publication supabase_realtime add table sol_stan_fee_events;
  end if;
end $$;
