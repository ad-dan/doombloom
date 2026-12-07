-- DoomOrBloom Stan Auto-Management & Auto-Rotation Migration
-- Run in Supabase Dashboard -> SQL Editor after 20261207_stan_topic_lp.sql.

-- 1. Extend sol_stan_positions for Auto-Pilot vs Self-Custody & Rotation lineage
alter table sol_stan_positions
  add column if not exists management_mode text not null default 'autopilot' check (management_mode in ('autopilot', 'self')),
  add column if not exists lp_owner_address text,
  add column if not exists rotated_from_id uuid references sol_stan_positions(id) on delete set null,
  add column if not exists rotation_count integer not null default 0;

alter table sol_stan_positions
  drop constraint if exists sol_stan_positions_status_check;

alter table sol_stan_positions
  add constraint sol_stan_positions_status_check check (status in ('ACTIVE', 'ROTATED', 'EXITED'));

-- 2. Stan Rotation Audit Ledger
create table if not exists sol_stan_rotations (
  id uuid primary key default gen_random_uuid(),
  wallet_address text not null,
  topic text not null,
  from_market_pda text not null,
  from_question text not null,
  to_market_pda text not null,
  to_question text not null,
  rotated_usdc numeric not null,
  reason text not null,
  tx_sig text,
  created_at timestamptz not null default now()
);

create index if not exists idx_sol_stan_rotations_wallet
  on sol_stan_rotations (wallet_address, created_at desc);

create index if not exists idx_sol_stan_rotations_topic
  on sol_stan_rotations (topic, created_at desc);

alter table sol_stan_rotations enable row level security;

drop policy if exists "Public read sol_stan_rotations" on sol_stan_rotations;
create policy "Public read sol_stan_rotations"
  on sol_stan_rotations for select
  using (true);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'sol_stan_rotations'
  ) then
    alter publication supabase_realtime add table sol_stan_rotations;
  end if;
end $$;
