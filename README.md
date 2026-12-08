# Doblo

> **Trade nouns, not numbers.**

Doblo is a thesis-driven prediction market app on **Solana Devnet**. Instead of hunting across tabs to piece together odds and contracts, you connect a wallet, deposit Test USDC once (or claim $25 free Test USDC into your Doblo balance), pick **Doom** or **Bloom**, and let a small team of agents match the markets, sanity-check the sides, and execute every leg from your Doblo balance in one click without per-trade wallet popups.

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
- Pick a trending topic, choose **Doom** (bearish) or **Bloom** (bullish), pick a stake (`$2`–`$25` USDC), and execute instantly from your Doblo balance.

### 3. Stan a Topic (`/stan`)
Earn fees without guessing `YES` or `NO`.
- Allocate USDC (`$2`–`$25`) from your Doblo balance into a topic instead of taking a directional bet.
- Your liquidity spreads across active markets for that topic and earns **1% fees** on trades.
- As markets approach expiry or hit extreme odds, Doblo auto-rotates your liquidity into fresher pools so you aren't left exposed right before settlement.

---

## How It Works

### Unified Doblo Deposit Account
Connect Phantom, Solflare, or the 1-click Demo Wallet, sign in once via `signMessage`, and fund your Doblo balance via a single SPL deposit or the built-in **$25 Test USDC** faucet. Every trade, early exit, Stan LP allocation, and settled payout credits or debits your Doblo balance atomically, and you can withdraw mUSDC back to your Solana wallet anytime.

### Shared `pm-AMM` Liquidity
All three flows route into the same Devnet `pm-AMM` pools (powered by `@pm-amm/sdk` using Paradigm's Gaussian invariant with dynamic liquidity decay near expiry). When one person posts a thesis and another person fades it, both sides hit the same pool—turning disagreement into deeper liquidity rather than fragmented markets.

### The Agent Pipeline
- **Bloomer (`scout`)** — Turns a topic or take into a weighted 2–4 leg basket from Polymarket, Kalshi, Jupiter Predict, or custom Solana pools.
- **Doomer (`critic`)** — Checks `YES`/`NO` polarity alignment and expiry risk, and writes the opposing Counter-Take.
- **Zoomer (`trader`)** — Quotes the swaps and executes every leg atomically against `pm-AMM` on Devnet from your Doblo balance.
- **Boomer (`warden`)** — Seeds new pools, auto-credits settled winnings into your Doblo balance, and maintains resolver reliability scores (`/rep`).

### Risk-Free on Solana Devnet
Connect Phantom, Solflare, or the Instant Demo Wallet and click **Get $25** in the Doblo Account modal to try every flow—posting theses, trading baskets, stanning topics, selling early, and withdrawing—without real funds.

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
