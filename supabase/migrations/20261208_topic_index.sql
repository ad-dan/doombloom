-- Shared Doblo + Stan Topic Market Index
-- Run in Supabase Dashboard -> SQL Editor.
-- Persists the background-built topic -> markets index and prebuilt Bloom/Doom theses
-- so Railway restarts serve cached theses immediately (agents fall back to memory if absent).

create table if not exists sol_topic_index (
  topic_key text primary key,          -- normalized lowercase topic label
  topic text not null,
  category text,
  curated boolean not null default false,
  market_count integer not null default 0,
  payload jsonb not null,              -- TopicIndexEntry (markets[], theses{bloom,doom})
  updated_at timestamptz not null default now()
);

create index if not exists idx_sol_topic_index_curated
  on sol_topic_index (curated, updated_at desc);

-- Hot-path indexes used by the background loops / trade confirmation
create index if not exists idx_sol_positions_status_open
  on sol_positions (status)
  where status = 'OPEN';

create index if not exists idx_sol_positions_trade_tx_sig
  on sol_positions (trade_tx_sig)
  where trade_tx_sig is not null;

create index if not exists idx_sol_markets_open_expiry
  on sol_markets (expiry_ts)
  where status = 'OPEN';
