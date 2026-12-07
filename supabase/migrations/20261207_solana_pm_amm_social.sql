-- DoomOrBloom Solana pm-AMM & Social Feed Migration
-- Run this script once in your Supabase Dashboard -> SQL Editor (after 20261207_solana_tables.sql).

-- 1. On-chain pm-AMM Markets registry (deduplicated by market_id_hex & external_condition_id)
create table if not exists sol_markets (
  id uuid primary key default gen_random_uuid(),
  market_id_hex text unique not null,
  onchain_market_id bigint unique,
  market_pda text not null,
  vault_pda text not null,
  yes_mint text,
  no_mint text,
  source_type text not null check (source_type in ('MIRRORED', 'CUSTOM_PYTH', 'CUSTOM_EVENT')),
  external_condition_id text,
  question text not null,
  yes_price numeric not null default 0.5,
  reserve_yes numeric not null default 0,
  reserve_no numeric not null default 0,
  liquidity_l0 numeric not null default 0,
  expiry_ts timestamptz not null,
  pyth_feed_id text,
  target_price numeric,
  status text not null default 'OPEN' check (status in ('OPEN', 'RESOLVED_YES', 'RESOLVED_NO')),
  init_tx_sig text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sol_markets_condition_id
  on sol_markets (external_condition_id)
  where external_condition_id is not null;

create index if not exists idx_sol_markets_status
  on sol_markets (status, created_at desc);

-- 2. Alter sol_theses for Tweet Thesis + Quick Conviction + APE/FADE social graph
alter table sol_theses
  add column if not exists entry_mode text not null default 'quick' check (entry_mode in ('tweet', 'quick')),
  add column if not exists raw_text text,
  add column if not exists is_public boolean not null default true,
  add column if not exists parent_thesis_id uuid references sol_theses(id) on delete set null,
  add column if not exists trade_action text not null default 'ORIGINAL' check (trade_action in ('ORIGINAL', 'APE', 'FADE')),
  add column if not exists counter_take text,
  add column if not exists legs_blueprint jsonb,
  add column if not exists trade_tx_sig text;

alter table sol_theses
  alter column deposit_tx_hash drop not null,
  alter column position_tx_hash drop not null,
  alter column funding_source set default 'phantom_direct';

create index if not exists idx_sol_theses_public_created
  on sol_theses (is_public, created_at desc);

create index if not exists idx_sol_theses_parent
  on sol_theses (parent_thesis_id)
  where parent_thesis_id is not null;

-- 3. Alter sol_positions for pm-AMM UserPosition PDAs and non-custodial Solana txs
alter table sol_positions
  add column if not exists market_id_hex text,
  add column if not exists onchain_market_id bigint,
  add column if not exists market_pda text,
  add column if not exists yes_mint text,
  add column if not exists no_mint text,
  add column if not exists position_pda text,
  add column if not exists user_address text,
  add column if not exists source_type text check (source_type in ('MIRRORED', 'CUSTOM_PYTH', 'CUSTOM_EVENT')),
  add column if not exists trade_tx_sig text,
  add column if not exists claim_tx_sig text;

create index if not exists idx_sol_positions_user
  on sol_positions (user_address)
  where user_address is not null;

create index if not exists idx_sol_positions_market_hex
  on sol_positions (market_id_hex)
  where market_id_hex is not null;

-- 4. RLS for sol_markets (public read for UI + Realtime, writes restricted to service_role)
alter table sol_markets enable row level security;

drop policy if exists "Public read sol_markets" on sol_markets;
create policy "Public read sol_markets"
  on sol_markets for select
  using (true);

-- 5. Enable Supabase Realtime on sol_markets
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'sol_markets'
  ) then
    alter publication supabase_realtime add table sol_markets;
  end if;
end $$;
