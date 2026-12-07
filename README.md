# Doblo

> **Trade nouns, not numbers.**

Doblo is a non-custodial prediction market app on **Solana Devnet**. Instead of hunting across tabs to piece together odds and contracts, you start with a topic or a plain-English take, pick **Doom** or **Bloom**, and let a small team of agents match the markets, sanity-check the sides, and bundle everything into one Phantom or Solflare signature.

- **Live App:** https://doblo.vercel.app
- **LLM Overview:** https://doblo.vercel.app/llms.txt

---

## Three Ways to Play

### 1. Post a Thesis (`/thesis`)
Write what you think will happen in plain English—no gas and no transaction required to post.
- Doblo breaks your take into a 2–4 leg market basket across Polymarket, Kalshi, Jupiter Predict, or custom Solana pools.
- It automatically writes an opposing **Counter-Take** right underneath.
- Anyone on the feed can **APE** (back your basket as proposed) or **FADE** (flip every leg `YES ↔ NO`) in one click.

### 2. Quick Doom or Bloom (`/doblo`)
Skip the write-up when you already have a view on a topic.
- Pick a trending topic, choose **Doom** (bearish) or **Bloom** (bullish), pick a stake (`$2`–`$25` USDC), and confirm once.

### 3. Stan a Topic (`/stan`)
Earn fees without guessing `YES` or `NO`.
- Deposit USDC (`$2`–`$25`) into a topic instead of taking a directional bet.
- Your liquidity spreads across active markets for that topic and earns **1% fees** on trades.
- As markets approach expiry or hit extreme odds, Doblo auto-rotates your liquidity into fresher pools so you aren't left exposed right before settlement.

---

## How It Works

### Shared `pm-AMM` Liquidity
All three flows route into the same Devnet `pm-AMM` pools (powered by `@pm-amm/sdk` using Paradigm's Gaussian invariant with dynamic liquidity decay near expiry). When one person posts a thesis and another person fades it, both sides hit the same pool—turning disagreement into deeper liquidity rather than fragmented markets.

### The Agent Pipeline
- **Bloomer (`scout`)** — Turns a topic or take into a weighted 2–4 leg basket from Polymarket, Kalshi, Jupiter Predict, or custom Solana pools.
- **Doomer (`critic`)** — Checks `YES`/`NO` polarity alignment and expiry risk, and writes the opposing Counter-Take.
- **Zoomer (`trader`)** — Quotes the swaps and packs every leg into a single `VersionedTransaction` for 1-click wallet signing.
- **Boomer (`warden`)** — Seeds new pools when needed, tracks settlements, and maintains resolver reliability scores (`/rep`).

### Risk-Free on Solana Devnet
Connect Phantom or Solflare and click **Mint 1,000 Test USDC** in the header to try every flow—posting theses, trading baskets, stanning topics, selling early, and claiming settled payouts—without real funds.

---

## Repo Structure

```text
apps/
  web/        Next.js App Router frontend (/, /thesis, /doblo, /stan, /positions, /agents, /rep)
  agents/     Hono TypeScript API for the 4-agent pipeline, Stan LP engine, and tx builders
packages/
  shared/     Shared types, pm-AMM curve helpers, topic matching, and Devnet addresses
supabase/
  migrations/ Postgres schema and Realtime setup for markets, theses, positions, logs, and Stan
```

Key Devnet addresses live in [`packages/shared/addresses.json`](packages/shared/addresses.json):
- `pm_amm` Program: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- Devnet Test USDC Mint: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`

---

## Local Development

### Prerequisites
- Node.js and `pnpm`
- A Supabase project with the migrations in [`supabase/migrations/`](supabase/migrations) applied
- Environment variables configured:
  - **Root / `apps/web` (`.env.local`):** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `RAILWAY_API_URL` (e.g. `http://localhost:3001`), and optionally `NEXT_PUBLIC_SOLANA_RPC_URL` / `NEXT_PUBLIC_SITE_URL`
  - **`apps/agents` (`.env`):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WARDEN_KEYPAIR`, `LLM_API_KEY` (plus optional `SOLANA_RPC_URL`, `LLM_BASE_URL`, `LLM_MODEL`, `JUPITER_API_KEY`, `PYTH_API_KEY`)

### Commands

```bash
# Install dependencies
pnpm install

# Run frontend and agent service in separate terminals
pnpm dev:web
pnpm dev:agents

# Typecheck and build all workspace packages
pnpm typecheck
pnpm build
```
