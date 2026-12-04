# DoomOrBloom — Solo Build Plan & Execution Roadmap

> **Builder Mode:** Solo (`1` developer)
> **Deadline:** **December 6, 2026 at 17:00 UTC** (`Dec 7, 01:00 UTC+8` — ~69.5 hours remaining)
> **Estimated Focused Effort:** ~24–27 hours across 3 sprints (leaving ~40+ hours of sleep, debugging buffer, and video/submission polish)

---

## Golden Rules for a Solo 3-Day Hackathon

1. **Lock down the Sepolia on-chain spine first (Phase 1–2):** Never build the UI before you have real Sepolia transaction hashes for: (a) Bloxchain account creation, (b) 1 allowed Uniswap swap + `DoomBloomMarketSim` bet, (c) 1 rejected `GuardController` rogue call, and (d) live ENSv2 + ERC-8004 resolution.
2. **Verify installed `.d.ts` before coding SDK calls:** Always inspect `node_modules/@bloxchain/sdk`, `@bloxchain/contracts/official-deployed-addresses.json`, and `@ensdomains/ensjs` types first to prevent hallucinated method signatures.
3. **Smart-account-safe defaults:**
   - Use **`x-permit2-disabled: true`** + **`X-Agent-Info`** on Uniswap Trading API calls so the Bloxchain smart account avoids Permit2 ECDSA signature errors.
   - Use **`MetaTransactionSigner`** raw digest signing (**never** `personal_sign`) + `WARDEN` (`BROADCASTER_ROLE`) for instant Bloxchain **auto-execute**.
   - Use verified Sepolia `USDC` (`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`) liquidity on Uniswap + funded `DoomBloomMarketSim` reserve so swaps and payouts never fail mid-demo.

---

## Sprint 1 (Day 1 — ~8 Hours): Monorepo & Sepolia On-Chain Spine

### Phase 0: Workspace, Keys & Testnet Prep (~1.5 hrs)
- [x] **Scaffold monorepo** (`pnpm-workspace.yaml`, `apps/web`, `apps/agents`, `packages/contracts`, `packages/shared`).
- [x] **Create & fund Sepolia EOA wallets** (`deployer`, `trader`, `warden`, `backup` recorded in `packages/shared/addresses.json`).
- [x] **Provision free cloud accounts & keys:**
  - Create **Supabase** project, run SQL schema from `ARCHITECTURE.md` (`theses`, `positions`, `agent_logs`, `x402_receipts`), and enable **Realtime** on `theses`, `positions`, `agent_logs`.
  - Confirm **Uniswap Developer API Key** (`developers.uniswap.org`) and **Sepolia RPC URL** in `.env`.
  - Confirm base `.eth` name (`doombloom.eth`) on **Sepolia ENSv2** (`ETHRegistrar`).

### Phase 1: Foundry Contracts & Sepolia Seed (~3 hrs)
- [x] Initialize Foundry in `packages/contracts` (`forge init`, install OpenZeppelin).
- [x] Implement & unit-test (`forge test`):
  - `DoomBloomDepositGateway.sol` (`depositNativeForThesis` wrapping ETH → WETH `0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14`, forwarding to shared Bloxchain account & emitting `ThesisDeposited`).
  - `DoomBloomMarketSim.sol` (`openPositions`, `settlePosition`, `getUserPositions`, payout in Sepolia `USDC`).
- [x] Deploy contracts to Sepolia (`0xeEDa...` gateway, `0x34fd...` marketSim) and test Uniswap `WETH` → `USDC` swap + reserve funding (`reserveSwap` & `reserveFund` txs in `packages/shared/addresses.json`).

### Phase 2: Shared Bloxchain Governed Account & Guardrails (~3.5 hrs)
- [x] Inspect `@bloxchain/sdk` type definitions and `@bloxchain/contracts/official-deployed-addresses.json` for Chain ID `11155111`.
- [x] Write & run `apps/agents/scripts/setup-bloxchain.ts` to:
  1. Resolve `BasicFactory` via `resolveOfficialNetwork(official, 11155111)` + `getOfficialBasicMint(network)`.
  2. Clone **1 shared Bloxchain Governed Account** (`initialOwner = OWNER`, `broadcaster = WARDEN`, `recovery = BACKUP`, `timeLockPeriodSec = 15n`), then call `setBloxchainAccount` on `DoomBloomDepositGateway` & `DoomBloomMarketSim` and write `bloxchainAccount` to `packages/shared/addresses.json`.
  3. Configure `RuntimeRBAC` permissions for `TRADER` (execution signer) and `WARDEN` (`BROADCASTER_ROLE`).
  4. Configure `GuardController` target+selector whitelists for `WETH`, Sepolia `USDC`, Uniswap `permit2DisabledProxy` (`0x02E5...`) / `UniversalRouter` (`0x7E4f...`), and `DoomBloomMarketSim`.
- [x] Write & run `apps/agents/scripts/verify-allowed-rejected.ts` on Sepolia:
  - **Allowed tx:** Sign with `MetaTransactionSigner` (`TRADER`) + broadcast via `WARDEN` to execute `USDC.approve` / Uniswap swap + `DoomBloomMarketSim.openPositions`. Save tx hash!
  - **Rejected tx:** Attempt an unwhitelisted external transfer from the Bloxchain account. Confirm on-chain revert and save Sepolia Etherscan tx link!

> **Sprint 1 Exit Gate:** You have real Sepolia Etherscan links for your contracts, Shared Bloxchain Account, 1 **allowed** auto-executed trade, and 1 **rejected** rogue action.

---

## Sprint 2 (Day 2 — ~10 Hours): Identity, Railway Agents & Light `x402`

### Phase 3: ENSv2 Subnames + ERC-8004 Registration (~2.5 hrs)
- [x] Deploy ENSv2 subregistry under `doombloom.eth` via `VerifiableFactory` (`0xDa70306C98E97eCe36F997a21368e53298572991`) + `UserRegistryImpl` (`0x0822d199699f0a9D378617817a1439663234a126`).
- [x] Register **4** subnames:
  - `bloomer.doombloom.eth` (`scout`)
  - `doomer.doombloom.eth` (`critic`)
  - `zoomer.doombloom.eth` (`trader`)
  - `boomer.doombloom.eth` (`warden`)
- [x] Mint **4** `agentId` entries in the **ERC-8004 Identity Registry** (`0x8004A818BFB912233c491871b3d84c89A494BD9e`) pointing `agentURI` to `https://<railway-app>/agents/{role}.json`.
- [x] Set **ENSIP-25** (`agent-registration[0x8004A818...][<agentId>]=1`) and **ENSIP-26** (`agent-endpoint[a2a]`, `agent-endpoint[mcp]`, `agent-endpoint[x402]`, `agent-context`) records on each of the 4 subnames.
- [x] Verify live resolution using `@ensdomains/ensjs` (`addEnsContracts(sepolia)`) via `UniversalResolverV2` (`0x24e1d8e068620b647ca097f961a61055f4f42d72`).

### Phase 4: Railway TypeScript Agent Brain & Auto-Execute Loop (~5.5 hrs)
- [x] Build `apps/agents/src/lib/polymarket.ts`:
  - Call `GET https://gamma-api.polymarket.com/public-search` and `/markets?active=true&closed=false`.
  - Parse stringified `outcomePrices` safely (`JSON.parse`), filter out illiquid/closed markets.
- [x] Build `apps/agents/src/agents/scout.ts`:
  - LLM structured prompt mapping `topic` + `doom|bloom` → 3–5 markets, `YES`/`NO` polarity, bps weights summing to `10_000`, and crisp rationale.
- [x] Build `apps/agents/src/agents/critic.ts` *(read-only adversarial auditor)*:
  - Audits `scout`'s candidate basket *before* any transaction is signed: catches inverse-phrasing / double-negative mistakes, flags thin liquidity or correlated event duplicates, adjusts or vetoes weak legs, re-normalizes remaining weights to `10_000 bps`, and emits `critic_audit` (`APPROVED` / `ADJUSTED` / `REJECTED`) to Supabase `agent_logs`.
- [x] Build `apps/agents/src/agents/trader.ts`:
  - Consumes `critic`'s audited basket, fetches Uniswap Trading API `/v1/quote` & `/v1/swap` with **`x-permit2-disabled: true`** and **`X-Agent-Info`** (`decision_origin: "autonomous"`).
  - Bundles/executes swap + `DoomBloomMarketSim.openPositions` through Bloxchain `GuardController` + `MetaTransactionSigner`.
- [x] Build `apps/agents/src/agents/warden.ts`:
  - Broadcasts `trader` meta-txs via `BROADCASTER_ROLE` (`auto-execute`).
  - Listens to `ThesisDeposited` on Sepolia (and accepts `POST /api/theses` fallback for instant UI responsiveness).
  - Runs a 60s mark-to-market ticker updating `positions.current_price` from Polymarket Gamma API.
  - Implements `POST /api/positions/:id/settle` calling `DoomBloomMarketSim.settlePosition` + submitting feedback to **ERC-8004 Reputation Registry** (`0x8004B663056A597Dffe9eCcC1965A193B7388713`).
  - Implements `POST /api/demo/rogue-test` executing a deterministic unwhitelisted call to showcase Bloxchain on-chain rejection.
- [x] Stream every stage (`gamma_scan`, `llm_mapping`, `critic_audit`, `uniswap_swap`, `bloxchain_allowed`, `bloxchain_rejected`, `settlement`) to Supabase `agent_logs`.

### Phase 5: Light `x402` Endpoint & A2A Routes (~1.5 hrs)
- [x] Serve `GET /agents/:role.json` (ERC-8004 metadata JSON for `scout`, `critic`, `trader`, `warden`) and `POST /a2a/:role`.
- [x] Implement `GET /api/x402/thesis?topic=...&stance=...`:
  - Return **`402 Payment Required`** with Sepolia `USDC` payment instructions (`payTo = BLOXCHAIN_ACCOUNT_ADDRESS`, `amount = "100000"`, `network = "eip155:11155111"`).
  - On retry with `X-PAYMENT`, verify Sepolia `Transfer` receipt via `viem`, prevent replay via `x402_receipts`, log `x402_paid` to `agent_logs`, and return `scout` + `critic`'s audited Polymarket thesis JSON.
- [x] Deploy `apps/agents` to **Railway** and verify `GET /health`, ENSv2 URLs, and `/api/x402/thesis` end-to-end.

> **Sprint 2 Exit Gate:** Calling Railway with a Sepolia deposit tx (or testing `x402`) triggers live Polymarket analysis → `critic` adversarial audit → Uniswap swap → Bloxchain auto-execute → Supabase updates.

---

## Sprint 3 (Day 2 Late / Day 3 — ~8 Hours): Next.js UI, Polish & Submission

### Phase 6: Next.js Dashboard (`apps/web` on Vercel) (~4.5 hrs)
- [x] Build clean App Router dashboard with Neobrutalist sidebar navigation, `wagmi` + `viem` + Supabase Realtime, server-only `/api/rpc` & `/api/backend` proxies, and an **Admin Mode** toggle (default OFF):
  1. **Invest (`/`):** Focused topic composer (`"Trump"`, `"NVIDIA"`, `"Fed Rates"`, etc.), **Doom vs. Bloom** toggle, Sepolia ETH / WETH / USDC deposit button, and consumer-friendly step-by-step progress tracker.
  2. **Portfolio (`/portfolio`):** Live mark-to-market Polymarket odds vs. entry price, unrealized P&L, **"All Baskets" / "My Wallet Only"** filter, plus **"Fast-Forward Settle"** button unlocked in Admin Mode (triggers on-chain `DoomBloomMarketSim` settlement + ERC-8004 reputation score).
  3. **Agent Brain (`/agents`, Admin Mode):** Live Supabase Realtime feed showing `scout` Polymarket picks, `critic` adversarial audit verdict (`APPROVED` / `ADJUSTED` / `REJECTED`), `trader` Uniswap route, and `warden` Bloxchain execution tx links.
  4. **Governance & Security Panel (`/guardrails`, Admin Mode):** Displays Shared Bloxchain Account address, `GuardController` whitelisted targets, live **Allowed Tx Log**, and **"Trigger Rogue Agent Action (Test GuardController Reject)"** button displaying the on-chain reverted tx proof.
  5. **ENSv2 Identity & `x402` Explorer (`/explorer`, Admin Mode):** Live client-side ENSv2 resolution (`UniversalResolverV2`) of `bloomer/doomer/zoomer/boomer.doombloom.eth` showing ENSIP-25/26 records + **1-click "Pay 0.1 USDC via x402"** interactive demo panel.
- [x] Deploy to **Vercel**, set environment variables, and run live end-to-end QA on Sepolia (`https://doomorbloom.vercel.app`).

### Phase 7: Docs, Demo Video & Sponsor Submission (~3.5 hrs before Dec 6 17:00 UTC)
- [ ] Write **`README.md`** containing:
  - Architecture diagram & live Vercel + Railway URLs.
  - **Uniswap requirement:** Direct GitHub file/line pointers to `DoomBloomMarketSim.sol`, Uniswap pool/swap integration, and `trader.ts` Trading API calls.
  - **Bloxchain requirement:** Architecture overview + Sepolia Etherscan links for Bloxchain account deployment, **Allowed** tx(s), and **Rejected** tx(s).
  - **ENSv2 requirement:** List of registered Sepolia ENSv2 names, ERC-8004 IDs, and live resolution instructions.
- [ ] Write **`FEEDBACK.md`** detailing developer experience with Uniswap Trading API (`x-permit2-disabled`, `X-Agent-Info`, Sepolia liquidity) and Bloxchain SDK (`GuardController`, `MetaTransactionSigner`).
- [ ] Record **2–4 minute Demo Video** clearly demonstrating:
  1. Topic + Doom/Bloom deposit on Vercel.
  2. Live ENSv2 + ERC-8004 resolution (`bloomer` / `doomer` / `zoomer` / `boomer.doombloom.eth`).
  3. Polymarket Gamma analysis (`scout`) → adversarial audit (`critic`) → Uniswap Sepolia swap (`trader`) → Bloxchain **allowed** auto-execution (`warden`).
  4. **"Rogue Action" rejected on-chain** by Bloxchain `GuardController` (showing Etherscan revert).
  5. Live `x402` 402 → Sepolia USDC payment → 200 thesis response + simulated settlement.
- [ ] Submit **ETHGlobal project**, **Uniswap Developer Feedback Form** (`developers.uniswap.org/hackathon-feedback`), and **Bloxchain Builder Feedback Form**.

---

## Sponsor Qualification Checklist

| Sponsor Track | Prize Pool | Mandatory Requirements | Covered By |
| :--- | :--- | :--- | :--- |
| **ENSv2** | $5,000 | Live Sepolia ENSv2 resolution (no hardcoded mocks), real value for agent discovery, live Vercel URL | `bloomer/doomer/zoomer/boomer.doombloom.eth` via `UserRegistryImpl` + `UniversalResolverV2` + ENSIP-25/26 + ERC-8004 |
| **Uniswap Foundation** | $5,000 | Public GitHub repo, `README.md` pointers to contracts & API lines, `FEEDBACK.md`, Uniswap Feedback Form | `trader.ts` Trading API (`x-permit2-disabled: true`, `X-Agent-Info`) + Sepolia `WETH`/`USDC` liquidity + `README.md` + `FEEDBACK.md` |
| **Bloxchain (ParticleCS)** | $1,750 | Latest `@bloxchain/contracts` & `@bloxchain/sdk` using official Sepolia addresses, >=1 governed Account, public repo + explorer links, **2–4 min video with allowed & rejected action**, Bloxchain Feedback Form | Shared Bloxchain Account via `BasicFactory`, `RuntimeRBAC` + `GuardController` whitelists, `MetaTransactionSigner` auto-execute, Rogue Action UI demo |

---

## Emergency Scope-Cut Guide (If Behind Schedule on Day 2)

If any integration takes longer than budgeted, cut in **this exact order** (preserving all 3 sponsor prizes):
1. **Cut first:** Custom ERC-8004 *Reputation* write tx on settlement (keep ERC-8004 *Identity* minting + ENSIP-25/26, which is essential for ENSv2).
2. **Cut second:** Automatic 60s background Polymarket P&L cron (keep manual "Refresh Odds" button on UI calling `/api/theses/:id/refresh`).
3. **Cut third:** Full automated deposit event listener (rely directly on frontend calling `POST /api/theses` with the deposit `txHash`, verified on-chain by Railway via `viem.getTransactionReceipt`).
4. **Never cut:** Shared Bloxchain account (`allowed` + `rejected` Sepolia txs), real Uniswap swap on Sepolia, live ENSv2 Sepolia resolution, light `x402` endpoint, `README.md`, `FEEDBACK.md`, and the 2–4 min demo video.
