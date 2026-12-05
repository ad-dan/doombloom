# DoomOrBloom

> Autonomous conviction-to-prediction-market agent fleet on Ethereum Sepolia (`eip155:11155111`).

Users enter a market topic and choose **Doom** or **Bloom** (or fund their Sepolia USDC custody balance), and a four-agent fleet (`Bloomer` / `scout`, `Doomer` / `critic`, `Zoomer` / `trader`, `Boomer` / `warden`) scans live Polymarket Gamma markets, runs an adversarial risk/polarity audit, swaps deposits into Sepolia `USDC` via the **Uniswap Trading API**, and executes simulated positions through a **Bloxchain Governed Account** (`GuardController` + `RuntimeRBAC` + `MetaTransactionSigner`). Agent identities and endpoints resolve live on Sepolia via **ENSv2** and **ERC-8004**.

## Live Links & Submission Artifacts

- **Frontend (Vercel):** https://doomorbloom.vercel.app
- **Agent Service (Railway):** https://doomorbloom-agents.up.railway.app
- **Architecture Doc:** [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Developer Feedback:** [`FEEDBACK.md`](FEEDBACK.md)
- **Demo Video (2–4 min):** _TBD — add link after recording allowed + rejected on-chain demo_
- **Feedback Forms (complete before final submission):**
  - Uniswap Developer Feedback Form: https://developers.uniswap.org/hackathon-feedback
  - Bloxchain Builder Feedback Form: https://forms.gle/DKkTisEkeEeh7nay7

---

## Architecture & Monorepo Layout

```
User (Sepolia Wallet)
  │  ETH / WETH / USDC deposit
  ▼
DoomBloomDepositGateway (0x1a3f...DDBe) ──▶ Shared Bloxchain BasicAccount (0xb574...95B6)
                                                │
   ┌────────────────────────────────────────────┼───────────────────────────────────────────┐
   ▼                                            ▼                                           ▼
Uniswap Trading API                    GuardController + RuntimeRBAC               DoomBloomMarketSim
(WETH → Sepolia USDC via               (Whitelisted selectors/targets +            (0x3578...e901:
 permit2DisabledProxy 0x02E5...2a9)     TargetNotWhitelisted on-chain revert)       credit, open, settle)
```

- `apps/web` — Next.js App Router dashboard (`wagmi`, `viem`, Supabase Realtime, live Sepolia ENSv2 resolution, `/guardrails` rogue-action demo, `/explorer` ENSv2 + `x402` panel)
- `apps/agents` — Always-on TypeScript agent service (`scout` / `bloomer`, `critic` / `doomer`, `trader` / `zoomer`, `warden` / `boomer`, `x402` endpoint)
- `packages/contracts` — Foundry smart contracts (`DoomBloomDepositGateway.sol`, `DoomBloomMarketSim.sol`)
- `packages/shared` — Shared ABIs, Sepolia [`addresses.json`](packages/shared/addresses.json), ENSv2/ERC-8004 constants, and TypeScript DTOs

---

## Setup & Verification

### Prerequisites
- Node.js + `pnpm`
- Foundry (`forge`) for contract builds/tests in `packages/contracts`
- Configured env files (`.env.local` for `apps/web`, `apps/agents/.env` for the agent service, and `packages/contracts/.env` for Foundry deploys)

### Local Development & Checks
```bash
pnpm install
pnpm -r typecheck
pnpm -r build

# Run frontend and agent service in separate terminals
pnpm dev:web
pnpm dev:agents
```

### Sepolia Setup & Verification Scripts (`apps/agents/scripts`)
- Bloxchain account cloning, `GuardController` whitelists & `RuntimeRBAC` grants: [`apps/agents/scripts/setup-bloxchain.ts`](apps/agents/scripts/setup-bloxchain.ts)
- Allowed + rejected on-chain verification script: [`apps/agents/scripts/verify-allowed-rejected.ts`](apps/agents/scripts/verify-allowed-rejected.ts)
- ENSv2 subregistry/subname + ERC-8004 registration: [`apps/agents/scripts/register-ensv2-erc8004.ts`](apps/agents/scripts/register-ensv2-erc8004.ts)

---

## Sponsor Integrations & Code Pointers

### 1. Uniswap Foundation
- **Trading API Integration (`x-permit2-disabled: true` + `X-Agent-Info`):**
  - [`apps/agents/src/lib/uniswap.ts#L4-L124`](apps/agents/src/lib/uniswap.ts#L4-L124) — Calls `https://trade-api.gateway.uniswap.org/v1/quote` (`L71-L89`) with `x-permit2-disabled: 'true'` and `X-Agent-Info` (`L61-L69`), and falls back to `/v1/swap` (`L95-L114`) when inline `swapTransaction` is absent.
- **Autonomous `trader` (`zoomer`) Swap Execution:**
  - [`apps/agents/src/agents/trader.ts#L152-L255`](apps/agents/src/agents/trader.ts#L152-L255) — `swapDepositTokenToUsdc` quotes `WETH` → Sepolia `USDC`, approves the returned router via Bloxchain `GuardController` (`L195-L207`), signs and broadcasts the swap meta-transaction (`L216-L236`), and verifies on-chain `USDC` balance delta (`L238-L254`).
  - [`apps/agents/src/agents/trader.ts#L261-L345`](apps/agents/src/agents/trader.ts#L261-L345) — `executeDepositSwapAndCredit` converts non-USDC deposits on Uniswap and credits `DoomBloomMarketSim`.
- **Smart Contract & Guardrail Pointers:**
  - [`packages/contracts/src/DoomBloomDepositGateway.sol#L101-L185`](packages/contracts/src/DoomBloomDepositGateway.sol#L101-L185) — Wraps ETH → `WETH` (`0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14`) or accepts ERC-20 tokens into the shared Bloxchain account for Uniswap routing.
  - [`packages/contracts/src/DoomBloomMarketSim.sol#L164-L239`](packages/contracts/src/DoomBloomMarketSim.sol#L164-L239) — Accepts settled Sepolia `USDC` (`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`) for wallet credits and simulated positions.
  - [`apps/agents/src/lib/bloxchain.ts#L80-L91`](apps/agents/src/lib/bloxchain.ts#L80-L91) — `GuardController` target+selector whitelists for `permit2DisabledProxy` (`0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9`) and `UniversalRouter` (`0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3`).
- **Sepolia Proof Transactions:**
  - Reserve `WETH` → `USDC` swap: [`0x0f20c063f858983f4e9d6f54126a74c24b152efe67fbee44454db10c6229364c`](https://sepolia.etherscan.io/tx/0x0f20c063f858983f4e9d6f54126a74c24b152efe67fbee44454db10c6229364c)
  - Guarded agent `WETH` → `USDC` swap: [`0x171d66a8129f7e7a7455bc0d282dea0368dc611418ef41b7dfcfb75329772972`](https://sepolia.etherscan.io/tx/0x171d66a8129f7e7a7455bc0d282dea0368dc611418ef41b7dfcfb75329772972)
- **Developer Feedback:** [`FEEDBACK.md`](FEEDBACK.md#1-uniswap-trading-api--sepolia-liquidity)

---

### 2. Bloxchain (ParticleCS)
Built with `@bloxchain/contracts` (`2.0.0`) and `@bloxchain/sdk` (`2.0.2`) using official Sepolia deployment addresses (`official-deployed-addresses.json`).

- **Integration & Policy Code Pointers:**
  - [`apps/agents/src/lib/bloxchain.ts#L55-L164`](apps/agents/src/lib/bloxchain.ts#L55-L164) — `DOOMBLOOM_GUARDED_SPECS` target+selector allowlist and official Sepolia network resolution (`resolveOfficialNetwork`, `assertNetworkIsOfficial`, `getOfficialBasicMint`).
  - [`apps/agents/src/lib/bloxchain.ts#L241-L339`](apps/agents/src/lib/bloxchain.ts#L241-L339) — `signGuardedMetaTx` (`MetaTransactionSigner` raw digest signing) and `executeSignedMetaTxAsBroadcaster` (`BROADCASTER_ROLE` execution + `waitForTransactionAndAssertInner`).
  - [`apps/agents/scripts/setup-bloxchain.ts#L190-L487`](apps/agents/scripts/setup-bloxchain.ts#L190-L487) — `BasicFactory.cloneBlox`, `GuardController` schema/whitelist batches, `RuntimeRBAC` role grants (`TRADER_ROLE` + `BROADCASTER_ROLE`), and `flowReadiness` verification.
  - [`apps/agents/scripts/verify-allowed-rejected.ts#L304-L374`](apps/agents/scripts/verify-allowed-rejected.ts#L304-L374) — Automated verification of allowed meta-tx execution and on-chain `TargetNotWhitelisted` rejection.
  - [`apps/agents/src/agents/warden.ts#L1435-L1522`](apps/agents/src/agents/warden.ts#L1435-L1522) & [`apps/agents/src/index.ts#L451`](apps/agents/src/index.ts#L451) — Live `POST /api/demo/rogue-test` endpoint triggered from [`RogueActionDemo.tsx`](apps/web/src/components/RogueActionDemo.tsx) on `/guardrails`.
- **Deployed Contracts & Sepolia Explorer Links:**
  - Shared Governed Account (`BasicAccount` clone): [`0xb5744D57471b132Cbbce8E6969eD1673C2eF95B6`](https://sepolia.etherscan.io/address/0xb5744D57471b132Cbbce8E6969eD1673C2eF95B6)
  - `DoomBloomDepositGateway`: [`0x1a3f409a83aD89491BB0825Dcd4B61496363DDBe`](https://sepolia.etherscan.io/address/0x1a3f409a83aD89491BB0825Dcd4B61496363DDBe)
  - `DoomBloomMarketSim`: [`0x3578AEEA92C469C87F5Fd864e3130d0548dEe901`](https://sepolia.etherscan.io/address/0x3578AEEA92C469C87F5Fd864e3130d0548dEe901)
  - Account Clone Tx: [`0x9e9c9283ee3c171d7c9f3e1096af81c3011a39dd08f16ae3ef88661b83c9e857`](https://sepolia.etherscan.io/tx/0x9e9c9283ee3c171d7c9f3e1096af81c3011a39dd08f16ae3ef88661b83c9e857)
  - **Allowed Actions (Sepolia):**
    - Approve `WETH`: [`0x47fe4bcf0f8d281890dc7abf0f8d16da822644fb10008d08275a8b7cede9c6ea`](https://sepolia.etherscan.io/tx/0x47fe4bcf0f8d281890dc7abf0f8d16da822644fb10008d08275a8b7cede9c6ea)
    - Uniswap `WETH` → `USDC` Swap: [`0x171d66a8129f7e7a7455bc0d282dea0368dc611418ef41b7dfcfb75329772972`](https://sepolia.etherscan.io/tx/0x171d66a8129f7e7a7455bc0d282dea0368dc611418ef41b7dfcfb75329772972)
    - Approve `USDC`: [`0xf250f7480ba507196d6682c186619b79d46e303d6ab41fd3df26c2a55dbf067a`](https://sepolia.etherscan.io/tx/0xf250f7480ba507196d6682c186619b79d46e303d6ab41fd3df26c2a55dbf067a)
    - `DoomBloomMarketSim.openPositions`: [`0x33757f1e94b7cc4d456a212582f5d40aa513f7af333ff4468dfe0201a075370b`](https://sepolia.etherscan.io/tx/0x33757f1e94b7cc4d456a212582f5d40aa513f7af333ff4468dfe0201a075370b)
  - **Rejected Rogue Action (On-Chain Revert):**
    - `TargetNotWhitelisted(0x000000000000000000000000000000000000dEaD, 0xa9059cbb)`: [`0xda8911efd97757d8c346517df7f41f03aed0538ef43c5aefb44f58463e9236c9`](https://sepolia.etherscan.io/tx/0xda8911efd97757d8c346517df7f41f03aed0538ef43c5aefb44f58463e9236c9)
- **Developer Feedback:** [`FEEDBACK.md`](FEEDBACK.md#2-bloxchain-sdk--contracts-particlecs)

---

### 3. ENSv2 & ERC-8004
- **Parent Domain & Subregistry (Sepolia):** `doombloom.eth` (`subregistry`: [`0xC45801078536D283396a879C190Ef69DC6D31F64`](https://sepolia.etherscan.io/address/0xC45801078536D283396a879C190Ef69DC6D31F64))
- **Registered Subnames & ERC-8004 Identity IDs (`0x8004A818BFB912233c491871b3d84c89A494BD9e`):**
  - `bloomer.doombloom.eth` (`scout`) — ERC-8004 `#11594`
  - `doomer.doombloom.eth` (`critic`) — ERC-8004 `#11595`
  - `zoomer.doombloom.eth` (`trader`) — ERC-8004 `#11596`
  - `boomer.doombloom.eth` (`warden`) — ERC-8004 `#11597`
- **Code Pointers:**
  - [`apps/agents/src/lib/ensv2.ts`](apps/agents/src/lib/ensv2.ts) & [`packages/shared/src/ens.ts`](packages/shared/src/ens.ts) — Live ENSv2 resolution + ENSIP-25/ENSIP-26 record keys
  - [`apps/agents/src/lib/erc8004.ts`](apps/agents/src/lib/erc8004.ts) & [`apps/agents/scripts/register-ensv2-erc8004.ts`](apps/agents/scripts/register-ensv2-erc8004.ts) — ERC-8004 identity minting & post-settlement reputation feedback
  - [`apps/web/src/components/EnsDirectory.tsx`](apps/web/src/components/EnsDirectory.tsx) — Live Sepolia ENSv2 + ERC-8004 UI directory (`/explorer`)
