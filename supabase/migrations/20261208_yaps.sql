-- Doblo Yaps Migration (Completely isolated from core Doblo markets/agents/Stan)
-- Run this script once in your Supabase Dashboard -> SQL Editor.

-- 1. User-created custom pm-AMM Yaps (self-resolved, no oracle)
create table if not exists sol_yaps (
  id uuid primary key default gen_random_uuid(),
  creator_address text not null,
  question text not null,
  access_mode text not null default 'open' check (access_mode in ('open', 'whitelisted')),
  invite_code text unique,
  duration_preset text not null check (duration_preset in ('1d', '1w', '1m')),
  seed_liquidity_usdc numeric not null check (seed_liquidity_usdc >= 1),
  l_param numeric not null check (l_param > 0),
  reserve_yes numeric not null check (reserve_yes >= 0),
  reserve_no numeric not null check (reserve_no >= 0),
  yes_price numeric not null default 0.5 check (yes_price >= 0 and yes_price <= 1),
  fee_bps integer not null default 100 check (fee_bps >= 0 and fee_bps <= 1000),
  accrued_fees_usdc numeric not null default 0,
  volume_usdc numeric not null default 0,
  trade_count integer not null default 0,
  status text not null default 'OPEN' check (status in ('OPEN', 'RESOLVED_YES', 'RESOLVED_NO', 'VOID')),
  resolved_outcome text check (resolved_outcome in ('YES', 'NO', 'VOID')),
  creator_payout_usdc numeric not null default 0,
  expires_at timestamptz not null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sol_yaps_status_created
  on sol_yaps (status, created_at desc);

create index if not exists idx_sol_yaps_creator
  on sol_yaps (creator_address, created_at desc);

-- 2. Whitelisted wallets for private Yaps
create table if not exists sol_yap_whitelist (
  yap_id uuid not null references sol_yaps(id) on delete cascade,
  wallet_address text not null,
  added_by text not null default 'creator' check (added_by in ('creator', 'invite_link')),
  created_at timestamptz not null default now(),
  primary key (yap_id, wallet_address)
);

create index if not exists idx_sol_yap_whitelist_wallet
  on sol_yap_whitelist (wallet_address);

-- 3. Per-user YES/NO share positions in a Yap
create table if not exists sol_yap_positions (
  id uuid primary key default gen_random_uuid(),
  yap_id uuid not null references sol_yaps(id) on delete cascade,
  wallet_address text not null,
  yes_shares numeric not null default 0 check (yes_shares >= 0),
  no_shares numeric not null default 0 check (no_shares >= 0),
  cost_basis_usdc numeric not null default 0,
  payout_usdc numeric not null default 0,
  settled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (yap_id, wallet_address)
);

create index if not exists idx_sol_yap_positions_wallet
  on sol_yap_positions (wallet_address, updated_at desc);

create index if not exists idx_sol_yap_positions_yap
  on sol_yap_positions (yap_id);

-- 4. Trade history per Yap
create table if not exists sol_yap_trades (
  id uuid primary key default gen_random_uuid(),
  yap_id uuid not null references sol_yaps(id) on delete cascade,
  wallet_address text not null,
  action text not null check (action in ('BUY_YES', 'BUY_NO', 'SELL_YES', 'SELL_NO')),
  usdc_amount numeric not null,
  shares_amount numeric not null,
  fee_usdc numeric not null default 0,
  avg_price numeric not null,
  price_after numeric not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_sol_yap_trades_yap_created
  on sol_yap_trades (yap_id, created_at desc);

create index if not exists idx_sol_yap_trades_wallet
  on sol_yap_trades (wallet_address, created_at desc);

-- 5. RLS: public read, writes restricted to service_role
alter table sol_yaps enable row level security;
alter table sol_yap_whitelist enable row level security;
alter table sol_yap_positions enable row level security;
alter table sol_yap_trades enable row level security;

drop policy if exists "Public read sol_yaps" on sol_yaps;
create policy "Public read sol_yaps"
  on sol_yaps for select
  using (true);

drop policy if exists "Public read sol_yap_whitelist" on sol_yap_whitelist;
create policy "Public read sol_yap_whitelist"
  on sol_yap_whitelist for select
  using (true);

drop policy if exists "Public read sol_yap_positions" on sol_yap_positions;
create policy "Public read sol_yap_positions"
  on sol_yap_positions for select
  using (true);

drop policy if exists "Public read sol_yap_trades" on sol_yap_trades;
create policy "Public read sol_yap_trades"
  on sol_yap_trades for select
  using (true);
