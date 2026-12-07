-- DoomOrBloom Solana Fork Migration (Isolated `sol_*` tables in `public` schema)
-- Run this script once in your Supabase Dashboard -> SQL Editor.
-- Keeps the existing ETHGlobal Sepolia tables (`theses`, `positions`, etc.) untouched.

-- 1. User thesis runs
create table if not exists sol_theses (
  id uuid primary key default gen_random_uuid(),
  onchain_thesis_id text unique not null,
  user_address text not null,
  topic text not null,
  stance text not null check (stance in ('doom', 'bloom')),
  deposit_token text,
  deposit_amount_raw text,
  deposit_tx_hash text,
  amount_usd numeric,
  stake_usdc_raw text,
  funding_source text not null default 'wallet_balance',
  swap_tx_hash text,
  position_tx_hash text,
  status text not null default 'queued',
  created_at timestamptz not null default now()
);

create index if not exists idx_sol_theses_user_created
  on sol_theses (user_address, created_at desc);

-- 2. Individual Solana prediction market positions
create table if not exists sol_positions (
  id uuid primary key default gen_random_uuid(),
  thesis_id uuid references sol_theses(id) on delete cascade,
  onchain_position_id bigint,
  condition_id text not null,
  market_slug text not null,
  question text not null,
  side text not null check (side in ('YES', 'NO')),
  entry_price numeric not null,
  current_price numeric not null,
  collateral_usdc numeric not null,
  shares numeric not null,
  rationale text not null,
  status text not null default 'OPEN' check (status in ('OPEN', 'WON', 'LOST', 'CLOSED')),
  payout_usdc numeric default 0,
  settlement_tx_hash text,
  updated_at timestamptz not null default now()
);

create index if not exists idx_sol_positions_thesis_id
  on sol_positions (thesis_id);

-- 3. Live agent reasoning & guardrails activity
create table if not exists sol_agent_logs (
  id uuid primary key default gen_random_uuid(),
  thesis_id uuid references sol_theses(id) on delete set null,
  agent_role text not null check (agent_role in ('scout', 'critic', 'trader', 'warden')),
  event_type text not null,
  message text not null,
  tx_hash text,
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_sol_agent_logs_created
  on sol_agent_logs (created_at desc);

-- 4. Per-user wallet balance & bet size limits (case-sensitive base58 pubkeys)
create table if not exists sol_wallet_accounts (
  user_address text primary key,
  available_usdc_raw bigint not null default 0 check (available_usdc_raw >= 0),
  locked_usdc_raw bigint not null default 0 check (locked_usdc_raw >= 0),
  min_bet_usd numeric,
  max_bet_usd numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Wallet transaction ledger
create table if not exists sol_wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  user_address text not null,
  type text not null check (type in ('deposit', 'bet_debit', 'bet_refund', 'winnings_credit', 'withdrawal')),
  token_address text,
  token_symbol text,
  token_amount_raw text,
  usdc_amount_raw bigint not null default 0,
  usd_amount numeric not null default 0,
  onchain_deposit_id text,
  tx_hash text,
  swap_tx_hash text,
  credit_tx_hash text,
  reference_id text,
  status text not null default 'pending' check (status in ('pending', 'swapping', 'confirming', 'completed', 'failed', 'refunded')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sol_wallet_tx_user_created
  on sol_wallet_transactions (user_address, created_at desc);

create unique index if not exists idx_sol_wallet_tx_unique_hash_type
  on sol_wallet_transactions (tx_hash, type)
  where tx_hash is not null;

create unique index if not exists idx_sol_wallet_tx_unique_deposit_id
  on sol_wallet_transactions (onchain_deposit_id)
  where onchain_deposit_id is not null;

-- 6. Atomic balance RPC helpers (no lower() so base58 Solana pubkeys stay exact)
create or replace function sol_ensure_wallet_account(p_user text)
returns sol_wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := trim(p_user);
  v_row sol_wallet_accounts;
begin
  insert into sol_wallet_accounts (user_address)
  values (v_user)
  on conflict (user_address) do nothing;

  select * into v_row from sol_wallet_accounts where user_address = v_user;
  return v_row;
end;
$$;

create or replace function sol_lock_wallet_balance_for_bet(
  p_user text,
  p_amount_raw bigint,
  p_protocol_min_usd numeric default 0.5
)
returns sol_wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := trim(p_user);
  v_row sol_wallet_accounts;
  v_amount_usd numeric := p_amount_raw::numeric / 1000000.0;
begin
  if p_amount_raw <= 0 then
    raise exception 'INVALID_BET_AMOUNT:Amount must be greater than zero';
  end if;

  if v_amount_usd < p_protocol_min_usd then
    raise exception 'BELOW_PROTOCOL_MIN:Minimum bet size is $%', p_protocol_min_usd;
  end if;

  insert into sol_wallet_accounts (user_address)
  values (v_user)
  on conflict (user_address) do nothing;

  select * into v_row
  from sol_wallet_accounts
  where user_address = v_user
  for update;

  if v_row.min_bet_usd is not null and v_amount_usd < v_row.min_bet_usd then
    raise exception 'BELOW_USER_MIN:Bet $% is below your minimum bet limit of $%', v_amount_usd, v_row.min_bet_usd;
  end if;

  if v_row.max_bet_usd is not null and v_amount_usd > v_row.max_bet_usd then
    raise exception 'ABOVE_USER_MAX:Bet $% exceeds your maximum bet limit of $%', v_amount_usd, v_row.max_bet_usd;
  end if;

  if v_row.available_usdc_raw < p_amount_raw then
    raise exception 'INSUFFICIENT_BALANCE:Available balance ($%) is less than $%',
      round((v_row.available_usdc_raw::numeric / 1000000.0), 2),
      round(v_amount_usd, 2);
  end if;

  update sol_wallet_accounts
  set available_usdc_raw = available_usdc_raw - p_amount_raw,
      locked_usdc_raw = locked_usdc_raw + p_amount_raw,
      updated_at = now()
  where user_address = v_user
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function sol_finalize_bet_debit(
  p_user text,
  p_amount_raw bigint
)
returns sol_wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := trim(p_user);
  v_row sol_wallet_accounts;
begin
  update sol_wallet_accounts
  set locked_usdc_raw = greatest(0, locked_usdc_raw - greatest(0, p_amount_raw)),
      updated_at = now()
  where user_address = v_user
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function sol_refund_locked_bet(
  p_user text,
  p_amount_raw bigint
)
returns sol_wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := trim(p_user);
  v_row sol_wallet_accounts;
  v_refund bigint;
begin
  select * into v_row
  from sol_wallet_accounts
  where user_address = v_user
  for update;

  if not found then
    return sol_ensure_wallet_account(v_user);
  end if;

  v_refund := least(v_row.locked_usdc_raw, greatest(0, p_amount_raw));

  update sol_wallet_accounts
  set locked_usdc_raw = locked_usdc_raw - v_refund,
      available_usdc_raw = available_usdc_raw + v_refund,
      updated_at = now()
  where user_address = v_user
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function sol_credit_wallet_balance(
  p_user text,
  p_amount_raw bigint
)
returns sol_wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := trim(p_user);
  v_row sol_wallet_accounts;
begin
  insert into sol_wallet_accounts (user_address, available_usdc_raw)
  values (v_user, greatest(0, p_amount_raw))
  on conflict (user_address) do update
    set available_usdc_raw = sol_wallet_accounts.available_usdc_raw + greatest(0, p_amount_raw),
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function sol_debit_wallet_withdrawal(
  p_user text,
  p_amount_raw bigint
)
returns sol_wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := trim(p_user);
  v_row sol_wallet_accounts;
begin
  insert into sol_wallet_accounts (user_address)
  values (v_user)
  on conflict (user_address) do nothing;

  update sol_wallet_accounts
  set available_usdc_raw = greatest(0, available_usdc_raw - greatest(0, p_amount_raw)),
      updated_at = now()
  where user_address = v_user
  returning * into v_row;

  return v_row;
end;
$$;

-- 7. RLS: public read for UI + Realtime, writes restricted to service_role
alter table sol_theses enable row level security;
alter table sol_positions enable row level security;
alter table sol_agent_logs enable row level security;
alter table sol_wallet_accounts enable row level security;
alter table sol_wallet_transactions enable row level security;

drop policy if exists "Public read sol_theses" on sol_theses;
create policy "Public read sol_theses"
  on sol_theses for select
  using (true);

drop policy if exists "Public read sol_positions" on sol_positions;
create policy "Public read sol_positions"
  on sol_positions for select
  using (true);

drop policy if exists "Public read sol_agent_logs" on sol_agent_logs;
create policy "Public read sol_agent_logs"
  on sol_agent_logs for select
  using (true);

drop policy if exists "Public read sol_wallet_accounts" on sol_wallet_accounts;
create policy "Public read sol_wallet_accounts"
  on sol_wallet_accounts for select
  using (true);

drop policy if exists "Public read sol_wallet_transactions" on sol_wallet_transactions;
create policy "Public read sol_wallet_transactions"
  on sol_wallet_transactions for select
  using (true);

-- 8. Enable Supabase Realtime on all sol_* tables
do $$
declare
  t text;
begin
  foreach t in array array[
    'sol_theses',
    'sol_positions',
    'sol_agent_logs',
    'sol_wallet_accounts',
    'sol_wallet_transactions'
  ]
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
