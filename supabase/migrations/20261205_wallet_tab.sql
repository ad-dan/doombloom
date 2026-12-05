-- DoomOrBloom Wallet Tab Migration
-- Run this script once in your Supabase Dashboard -> SQL Editor.

-- 1. Per-user wallet balance & bet size limits
create table if not exists wallet_accounts (
  user_address text primary key,
  available_usdc_raw bigint not null default 0 check (available_usdc_raw >= 0),
  locked_usdc_raw bigint not null default 0 check (locked_usdc_raw >= 0),
  min_bet_usd numeric,
  max_bet_usd numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Wallet transaction ledger (deposits, swaps, bet debits/refunds, settled winnings, withdrawals)
create table if not exists wallet_transactions (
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

create index if not exists idx_wallet_tx_user_created
  on wallet_transactions (user_address, created_at desc);

create unique index if not exists idx_wallet_tx_unique_hash_type
  on wallet_transactions (tx_hash, type)
  where tx_hash is not null;

create unique index if not exists idx_wallet_tx_unique_deposit_id
  on wallet_transactions (onchain_deposit_id)
  where onchain_deposit_id is not null;

-- 3. Update theses table so wallet-funded bets do not require per-bet deposit tx columns
alter table theses
  alter column deposit_token drop not null,
  alter column deposit_amount_raw drop not null,
  alter column deposit_tx_hash drop not null;

alter table theses
  add column if not exists amount_usd numeric,
  add column if not exists stake_usdc_raw text,
  add column if not exists funding_source text not null default 'wallet_balance';

-- 4. Atomic balance RPC helpers (invoked by Railway agents using service_role)
create or replace function ensure_wallet_account(p_user text)
returns wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := lower(trim(p_user));
  v_row wallet_accounts;
begin
  insert into wallet_accounts (user_address)
  values (v_user)
  on conflict (user_address) do nothing;

  select * into v_row from wallet_accounts where user_address = v_user;
  return v_row;
end;
$$;

create or replace function lock_wallet_balance_for_bet(
  p_user text,
  p_amount_raw bigint,
  p_protocol_min_usd numeric default 0.5
)
returns wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := lower(trim(p_user));
  v_row wallet_accounts;
  v_amount_usd numeric := p_amount_raw::numeric / 1000000.0;
begin
  if p_amount_raw <= 0 then
    raise exception 'INVALID_BET_AMOUNT:Amount must be greater than zero';
  end if;

  if v_amount_usd < p_protocol_min_usd then
    raise exception 'BELOW_PROTOCOL_MIN:Minimum bet size is $%', p_protocol_min_usd;
  end if;

  insert into wallet_accounts (user_address)
  values (v_user)
  on conflict (user_address) do nothing;

  select * into v_row
  from wallet_accounts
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

  update wallet_accounts
  set available_usdc_raw = available_usdc_raw - p_amount_raw,
      locked_usdc_raw = locked_usdc_raw + p_amount_raw,
      updated_at = now()
  where user_address = v_user
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function finalize_bet_debit(
  p_user text,
  p_amount_raw bigint
)
returns wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := lower(trim(p_user));
  v_row wallet_accounts;
begin
  update wallet_accounts
  set locked_usdc_raw = greatest(0, locked_usdc_raw - greatest(0, p_amount_raw)),
      updated_at = now()
  where user_address = v_user
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function refund_locked_bet(
  p_user text,
  p_amount_raw bigint
)
returns wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := lower(trim(p_user));
  v_row wallet_accounts;
  v_refund bigint;
begin
  select * into v_row
  from wallet_accounts
  where user_address = v_user
  for update;

  if not found then
    return ensure_wallet_account(v_user);
  end if;

  v_refund := least(v_row.locked_usdc_raw, greatest(0, p_amount_raw));

  update wallet_accounts
  set locked_usdc_raw = locked_usdc_raw - v_refund,
      available_usdc_raw = available_usdc_raw + v_refund,
      updated_at = now()
  where user_address = v_user
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function credit_wallet_balance(
  p_user text,
  p_amount_raw bigint
)
returns wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := lower(trim(p_user));
  v_row wallet_accounts;
begin
  insert into wallet_accounts (user_address, available_usdc_raw)
  values (v_user, greatest(0, p_amount_raw))
  on conflict (user_address) do update
    set available_usdc_raw = wallet_accounts.available_usdc_raw + greatest(0, p_amount_raw),
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function debit_wallet_withdrawal(
  p_user text,
  p_amount_raw bigint
)
returns wallet_accounts
language plpgsql
security definer
as $$
declare
  v_user text := lower(trim(p_user));
  v_row wallet_accounts;
begin
  insert into wallet_accounts (user_address)
  values (v_user)
  on conflict (user_address) do nothing;

  update wallet_accounts
  set available_usdc_raw = greatest(0, available_usdc_raw - greatest(0, p_amount_raw)),
      updated_at = now()
  where user_address = v_user
  returning * into v_row;

  return v_row;
end;
$$;

-- 5. RLS: public read for UI + Realtime, writes restricted to service_role
alter table wallet_accounts enable row level security;
alter table wallet_transactions enable row level security;

drop policy if exists "Public read wallet_accounts" on wallet_accounts;
create policy "Public read wallet_accounts"
  on wallet_accounts for select
  using (true);

drop policy if exists "Public read wallet_transactions" on wallet_transactions;
create policy "Public read wallet_transactions"
  on wallet_transactions for select
  using (true);

-- 6. Enable Supabase Realtime on new tables
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'wallet_accounts'
  ) then
    alter publication supabase_realtime add table wallet_accounts;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'wallet_transactions'
  ) then
    alter publication supabase_realtime add table wallet_transactions;
  end if;
end $$;
