# DoomOrBloom — System Architecture

> **Event:** [ETHGlobal Agentic Markets](https://ethglobal.com/events/agenticmarkets) (Dec 3–10, 2026 · Submission Due **Dec 6, 2026 at 17:00 UTC**)
> **Configuration:** Solo Build · 1 Shared Bloxchain Governed Account · Auto-Execute · Light `x402` Endpoint
> **Target Network:** Ethereum Sepolia (`eip155:11155111`) — Testnet Simulation Only

---

## 1. Architectural Overview

**DoomOrBloom** converts high-level user conviction (**Topic** + **Doom** / **Bloom**) into a diversified, auto-executed prediction market basket backed by live **Polymarket Gamma API** odds, **Uniswap** Sepolia swaps, **Bloxchain** on-chain governance, **ENSv2 + ERC-8004** verifiable agent identities, and a lightweight **Sepolia `x402`** API paywall for external agents.

Because all on-chain integrations run on **Ethereum Sepolia (`11155111`)**, the system avoids cross-chain bridging complexity while preserving strict non-custodial execution boundaries through a single shared **Bloxchain Governed Account**.

```mermaid
flowchart TB
    User["User Wallet (Sepolia)"] -->|"1. Topic + Doom/Bloom + Deposit ETH/WETH/USDC"| Web["Vercel: Next.js + wagmi/viem"]
    Web <-->|"Realtime Positions, Logs, x402 Status"| Supa[("Supabase Postgres + Realtime")]
    User -->|"Deposit via DepositGateway"| Blox["Shared Bloxchain Governed Account\n(SecureOwnable + RuntimeRBAC + GuardController)"]

    subgraph Railway["Railway: Always-On TypeScript Agent Service"]
        Scout["Seekoor (seekoor.doombloom.eth)\nPolymarket Gamma + LLM Mapper"]
        Critic["Doomoor (doomoor.doombloom.eth)\nAdversarial Risk & Polarity Auditor"]
        Trader["Tradoor (tradoor.doombloom.eth)\nUniswap + MetaTx Signer"]
        Warden["Watchoor (watchoor.doombloom.eth)\nBroadcaster + Mark-to-Market + ERC-8004"]
        X402["GET /api/x402/thesis\nHTTP 402 Paywall"]
    end

    ExtAgent["External AI Agent / Judge"] -->|"ENSv2 Resolve (ENSIP-25/26)"| ENS["Sepolia ENSv2 + ERC-8004"]
    ExtAgent -->|"x402 Request + Sepolia USDC Tx"| X402
    X402 -->|"Verify Payment to Bloxchain Vault"| Blox

    Web -->|"Trigger Thesis Run / Rogue Test"| Railway
    Scout -->|"GET /public-search, /markets"| Poly["Polymarket Gamma API (Public)"]
    Scout -->|"Candidate Basket + Weights"| Critic
    Critic -->|"Approved / Adjusted Basket"| Trader
    Trader -->|"Quote/Swap (x-permit2-disabled: true)"| UniAPI["Uniswap Trading API (11155111)"]
    Trader -->|"Signed MetaTx Payload"| Warden
    Warden -->|"Broadcast via BROADCASTER_ROLE"| Blox
    Blox -->|"Whitelisted Swap"| UniRouter["Uniswap Universal Router / Proxy"]
    Blox -->|"Whitelisted openPositions / settle"| Sim["DoomBloomMarketSim.sol"]
    Warden -->|"Poll Odds & Write P&L"| Supa
    Warden -->|"Post-Settlement Rating"| ERC8004["ERC-8004 Reputation Registry"]
```

---

## 2. Deployment Topology (Free-Tier Optimized)

| Layer | Host | Stack | Responsibility |
| :--- | :--- | :--- | :--- |
| **Frontend & API Proxy** | **Vercel (Free)** | Next.js App Router, Tailwind CSS, `wagmi`, `viem`, `@ensdomains/ensjs`, `@bloxchain/sdk` | Wallet connect, Topic + Doom/Bloom UI, Sepolia deposit, live Supabase Realtime reasoning & P&L feed, ENSv2 agent inspector, Judge **Allowed vs. Rejected** guardrail demo, and interactive `x402` test client. |
| **Agent Runtime** | **Railway (Free/Hobby)** | Node.js + TypeScript, Hono/Fastify, `viem`, `@bloxchain/sdk`, `@ensdomains/ensjs`, LLM SDK | Always-on worker (no 10s serverless timeouts): Polymarket Gamma client, LLM polarity mapper, Uniswap quote builder, Bloxchain meta-tx signer & broadcaster, 60s mark-to-market poller, A2A/MCP metadata endpoints, and HTTP `402` paywall. |
| **State & Streaming** | **Supabase (Free)** | Postgres + Supabase Realtime | Thesis runs, user portfolio allocations, Polymarket market snapshots, agent reasoning logs, Bloxchain allowed/rejected tx ledger, and `x402` payment replay table. |
| **On-Chain Layer** | **Ethereum Sepolia (`11155111`)** | Foundry (`DoomBloomDepositGateway`, `DoomBloomMarketSim`), Bloxchain `Account`, ENSv2, ERC-8004, Uniswap | Shared Bloxchain custody & policy enforcement, Uniswap swaps, simulated position receipts & payouts, live ENSv2 subname resolution, and ERC-8004 identity/reputation records. |

---

## 3. Canonical Sepolia Contract & API Inventory

All addresses below target **Ethereum Sepolia (Chain ID: `11155111`)**:

| Protocol / Component | Address / Endpoint | Source / Notes |
| :--- | :--- | :--- |
| **Bloxchain Infrastructure** | Resolved dynamically from `@bloxchain/contracts/official-deployed-addresses.json` | Use `resolveOfficialNetwork(official, 11155111)` & `getOfficialBasicMint(network)` via `@bloxchain/sdk`. |
| **Uniswap Trading API** | `https://trade-api.gateway.uniswap.org/v1` | `POST /quote` & `POST /swap` with `x-permit2-disabled: true` and `X-Agent-Info`. |
| **Uniswap Universal Router** | `0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3` | Official Sepolia deployment. |
| **Uniswap Permit2-Disabled Proxy** | `0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9` | Sepolia proxy returned when `x-permit2-disabled: true`. |
| **Sepolia WETH** | `0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14` | Official Sepolia Wrapped Ether. |
| **Sepolia USDC** | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` | Sepolia test USDC (used for swaps, simulated bets & `x402`). |
| **ENSv2 `RootRegistry`** | `0xB458D6a3a77919449d03e7A6903C26827c1eC43f` | Canonical Sepolia ENSv2 deployment. |
| **ENSv2 `ETHRegistry` / `ETHRegistrar`** | `0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4` / `0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3` | Base `.eth` registry and registrar (`doombloom.eth`). |
| **ENSv2 `UserRegistryImpl`** | `0x0822d199699f0a9D378617817a1439663234a126` | Subregistry implementation (`packages/shared/addresses.json`). |
| **ENSv2 `VerifiableFactory`** | `0xDa70306C98E97eCe36F997a21368e53298572991` | Deploys proxy subregistries/resolvers. |
| **ENSv2 `UniversalResolverV2`** | `0x24e1d8e068620b647ca097f961a61055f4f42d72` | Primary entry point for Sepolia ENSv2 resolution (`universalResolver`: `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe`). |
| **ERC-8004 Identity Registry** | `0x8004A818BFB912233c491871b3d84c89A494BD9e` | Mint `agentId` NFTs + `agentURI` metadata. |
| **ERC-8004 Reputation Registry** | `0x8004B663056A597Dffe9eCcC1965A193B7388713` | Post-settlement thesis performance ratings. |
| **ERC-8004 Validation Registry** | `0x8004Cb1BF31DAf7788923b405b754f57acEB4272` | Optional validation hooks (not required for MVP). |
| **Polymarket Gamma API** | `https://gamma-api.polymarket.com` | Public, no auth (`GET /public-search`, `GET /markets`, `GET /events`). |
| **Project Contracts (Deployed)** | `DoomBloomDepositGateway`: `0xeEDa38677eEE39f70113DD11bba2fD7274F2BF2E`<br>`DoomBloomMarketSim`: `0x34fd134BD5278da041E8461CA215019109FBFC2D` | Deployed on Sepolia in `packages/shared/addresses.json`. |

---

## 4. Shared Bloxchain Governance & Auto-Execute Design

### 4.1 Why 1 Shared Bloxchain Governed Account
For a solo build, deploying **one shared Bloxchain Governed Account** via `BasicFactory.cloneBlox(...)` removes per-user onboarding gas/latency while still demonstrating real non-custodial guardrails, multi-actor RBAC, and target/selector whitelisting. Per-user deposits and simulated positions are attributed individually on-chain inside `DoomBloomMarketSim.sol` and mirrored in Supabase.

### 4.2 Role & Key Separation (Multi-Actor Model)

| Actor | Wallet / Key | Bloxchain Role | On-Chain Authority |
| :--- | :--- | :--- | :--- |
| **Protocol Admin (Solo Builder)** | Admin EOA | `SecureOwnable` **Owner** + **Recovery** | Deploys account, configures `RuntimeRBAC` + `GuardController` whitelists, can pause/recover or update policies. Never exposed on Railway runtime. |
| **Scout Agent (`Seekoor`)** | Read-only (no private key needed) | **None** | Zero on-chain permissions. Reads Polymarket Gamma API and proposes candidate market baskets off-chain. |
| **Critic Agent (`Doomoor`)** | Read-only (no private key needed) | **None** | Zero on-chain permissions. Adversarial risk & polarity auditor that validates `scout`'s picks before `trader` executes. |
| **Trader Agent (`Tradoor`)** | `TRADER_PRIVATE_KEY` (Railway) | `RuntimeRBAC` **Execution Signer** | Authorized to prepare & sign EIP-712 meta-transactions via `MetaTransactionSigner` targeting **only** whitelisted selectors on `WETH`, `USDC`, Uniswap proxy/Universal Router, and `DoomBloomMarketSim`. |
| **Warden Agent (`Watchoor`)** | `WARDEN_PRIVATE_KEY` (Railway) | `SecureOwnable` **`BROADCASTER_ROLE`** + Settlement Signer | Submits `trader`'s signed meta-transactions on-chain (paying Sepolia gas for instant auto-execution) and triggers simulated settlements + ERC-8004 reputation updates. |

### 4.3 How Auto-Execute Works with Bloxchain
In Bloxchain's `EngineBlox` state machine:
- Standard `GuardController.executeWithTimeLock(...)` puts an operation in `PENDING` until `timeLockPeriodSec` expires.
- To support **instant auto-execute** after a user deposit without weakening on-chain policy checks:
  1. **Primary Path (Meta-Transaction Auto-Execute):** `trader` constructs the guarded execution call and signs the raw contract-generated digest using `MetaTransactionSigner` from `@bloxchain/sdk` (important: raw digest signing only—**never** `personal_sign`, as the contract uses raw `ecrecover`). `warden` (holding `BROADCASTER_ROLE`) broadcasts the signed payload on-chain for **immediate execution** without waiting for `timeLockPeriodSec`.
  2. **Fallback Path (Short Time-Lock):** Configure `timeLockPeriodSec = 15n` (15 seconds) on Sepolia so if a direct time-locked transaction is used (or demoed), `warden` can call `approveTimeLockExecution(txId)` automatically after 15s.

### 4.4 `GuardController` Whitelist Policy (Allowed vs. Rejected Demo)
Every external call from the Shared Bloxchain Account is validated by `GuardController`:

- **Whitelisted `(target, selector)` pairs (Allowed):**
  - `WETH`: `deposit()`, `approve(address,uint256)`
  - `USDC` (`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`): `approve(address,uint256)`
  - **Uniswap Swap Target** (`permit2DisabledProxy` `0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9` & Universal Router `0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3`): swap execution selector(s)
  - `DoomBloomMarketSim` (`0x34fd134BD5278da041E8461CA215019109FBFC2D`): `openPositions(...)`, `settlePosition(...)`
- **Rejected Actions (Enforced On-Chain for Bloxchain Demo Video & Judge UI):**
  - Calling any unwhitelisted address (e.g., an arbitrary EOA sweep `transfer(attacker, balance)`).
  - Calling an unauthorized selector on a whitelisted contract (e.g., calling `transferOwnership` or `withdrawReserve`).
  - Calling `executeWithTimeLock` / meta-tx from `scout`, `critic`, or an unauthorized EOA without `RuntimeRBAC` permissions.
  - The Next.js UI provides a **"Simulate Rogue Agent Action"** button that dispatches a real Sepolia transaction attempting an unauthorized transfer from the Bloxchain account—producing an on-chain reverted transaction hash logged in Supabase and displayed beside the successful allowed tx hashes.

---

## 5. Smart Contract Architecture (`packages/contracts`)

All custom contracts are written in Solidity with Foundry and deployed on Sepolia (`packages/shared/addresses.json`):

### 5.1 `DoomBloomDepositGateway.sol` (`0xeEDa38677eEE39f70113DD11bba2fD7274F2BF2E`)
- Thin entry point for user deposits into the shared system:
  - `depositNativeForThesis(string calldata topic, bool isDoom) external payable`: wraps Sepolia ETH into `WETH` (`0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14`), transfers WETH directly into the **Shared Bloxchain Governed Account**, and emits `ThesisDeposited(bytes32 indexed thesisId, address indexed user, string topic, bool isDoom, address token, uint256 amount)`.
  - `depositTokenForThesis(address token, uint256 amount, string calldata topic, bool isDoom) external`: accepts `WETH` or `USDC` directly into the **Shared Bloxchain Governed Account** and emits `ThesisDeposited(...)`.

### 5.2 `DoomBloomMarketSim.sol` (`0x34fd134BD5278da041E8461CA215019109FBFC2D`)
- Manages simulated prediction positions funded by the Bloxchain Governed Account:
  - **State:** `mapping(uint256 => Position) private _positions` storing `{ id, thesisId, user, conditionId, question, isYes, entryPriceBps, collateralAmount, shares, status (OPEN | WON | LOST), payoutAmount, openedAt, settledAt }`.
  - **`openPositions(bytes32 thesisId, address user, BetInput[] calldata bets)`** *(only `bloxchainAccount`)*: pulls total Sepolia `USDC` collateral via `transferFrom(bloxchainAccount, address(this), totalCollateral)`, records simulated shares (`shares = collateral * 10_000 / entryPriceBps`, validated at `100 <= entryPriceBps <= 9900`), and emits `PositionOpened(...)`.
  - **`settlePosition(uint256 positionId, bool winningOutcomeIsYes)`** *(only `bloxchainAccount` or authorized `warden`)*: marks position `WON` or `LOST`, computes payout (`shares` in `USDC` if won, `0` if lost) from the funded contract reserve (`reserveFund`), transfers `USDC` payout to `user`, and emits `PositionSettled(...)`.
  - **`getUserPositions(address user)`**: view helper for frontend/verification.

### 5.3 Uniswap Sepolia Swap Path
- Executes real **Uniswap Trading API** swaps (`WETH` → Sepolia `USDC` `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`) using **`x-permit2-disabled: true`** (`permit2DisabledProxy`: `0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9`) so `GuardController` executes standard ERC-20 `approve()` + Trading API `/swap` calldata directly from the Bloxchain smart account without Permit2 EOA signatures. *(Verified live in `addresses.json` `deployTxs.reserveSwap`.)*

---

## 6. Agent Fleet, Polymarket Intelligence & Identity

### 6.1 Four Role-Based Agents (`apps/agents`)

| Agent | Role Key | ENSv2 Subname (Sepolia) | Core Logic | Execution Scope |
| :--- | :--- | :--- | :--- | :--- |
| **Seekoor** | `scout` | `seekoor.doombloom.eth` | Queries Polymarket Gamma API (`GET /public-search?q=<topic>`, `GET /markets?active=true&closed=false`), filters by `liquidity` & `volume24hr`, uses structured LLM output to map **Doom/Bloom → YES/NO** + inverse-question check + allocation weights. Also serves the `x402` paywalled endpoint. | Read-only (no private key). |
| **Doomoor** | `critic` | `doomoor.doombloom.eth` | Adversarial **Risk & Polarity Auditor** sitting between `scout` and `trader`: independently verifies each market's framing against the user's Doom/Bloom thesis (catching double negatives or inverse wording errors), flags stale/low-liquidity or overly correlated picks, adjusts/drops weak legs, and emits a `critic_audit` verdict (`APPROVED` / `ADJUSTED` / `REJECTED`) before execution. | Read-only (no private key). |
| **Tradoor** | `trader` | `tradoor.doombloom.eth` | Converts deposit token (`WETH` → Sepolia `USDC`) via Uniswap Trading API (`x-permit2-disabled: true`, `X-Agent-Info`), encodes `DoomBloomMarketSim.openPositions` using `critic`-approved weights, and signs the Bloxchain `MetaTransactionSigner` payload. | `RuntimeRBAC` execution signer. |
| **Watchoor** | `warden` | `watchoor.doombloom.eth` | Holds Bloxchain `BROADCASTER_ROLE` to broadcast `trader`'s meta-tx immediately, polls Gamma API every 60s for live mark-to-market `outcomePrices` & P&L, triggers simulated settlement (`settlePosition`), and posts outcome feedback to **ERC-8004 Reputation Registry**. | `BROADCASTER_ROLE` + settlement + ERC-8004 reputation. |

### 6.2 Semantic Polarity Mapping & Adversarial Audit (`scout` → `critic`)
1. **`scout` Proposal:** Given `topic` (e.g., `"Trump"`), `stance` (`"doom"` | `"bloom"`), market `question`, `description`, `outcomes`, and parsed `outcomePrices`, `scout` outputs 3–5 liquid markets with directional `YES`/`NO` side, rationale, and normalized weights (`sum(weights) == 10_000 bps`).
2. **`critic` Audit Gate:** `critic` runs a dedicated adversarial LLM + rule pass over `scout`'s basket:
   - **Polarity Check:** Verifies e.g. `"Trump"` + **Doom** maps *"Approval rating below 40%"* → **`YES`** and *"Signs flagship bill into law"* → **`NO`** (rejecting or flipping misaligned legs).
   - **Liquidity & Concentration Check:** Drops markets below minimum depth/24h volume or duplicate overlapping event slugs, re-normalizing remaining weights to `10_000 bps`.
   - **Transparency:** Persists the audit decision (`critic_audit`) and before/after diff into Supabase `agent_logs` so users see the debate live before `trader` executes.

### 6.3 ENSv2 + ERC-8004 + ENSIP-25 / ENSIP-26 Setup
1. Base domain `doombloom.eth` registered on **Sepolia ENSv2** (`ETHRegistrar`).
2. Deploy a subregistry via ENSv2 `VerifiableFactory` (`0xDa70306C98E97eCe36F997a21368e53298572991`) + `UserRegistryImpl` (`0x0822d199699f0a9D378617817a1439663234a126`) and register `seekoor`, `doomoor`, `tradoor`, and `watchoor` subnames (`scout`, `critic`, `trader`, `warden` roles) with delegated EAC text-record rights.
3. Mint **4** agent IDs on the **ERC-8004 Identity Registry** (`0x8004A818BFB912233c491871b3d84c89A494BD9e`) pointing `agentURI` to hosted JSON profiles on Railway (`/agents/{scout|critic|trader|warden}.json`, declaring `eip155:11155111:0x8004A818...`).
4. Set text records on each of the 4 ENSv2 subnames (resolved live in UI via `UniversalResolverV2` `0x24e1d8e068620b647ca097f961a61055f4f42d72` + `@ensdomains/ensjs` `addEnsContracts(sepolia)`):
   - **ENSIP-25:** `agent-registration[0x8004A818BFB912233c491871b3d84c89A494BD9e][<agentId>] = "1"`
   - **ENSIP-26:**
     - `agent-endpoint[a2a]` = `https://<railway-host>/a2a/<role>`
     - `agent-endpoint[mcp]` = `https://<railway-host>/mcp/<role>` (optional lightweight JSON-RPC tool manifest)
     - `agent-endpoint[x402]` = `https://<railway-host>/api/x402/thesis` (on `seekoor`)
     - `agent-context` = `https://<railway-host>/agents/<role>.json`

---

## 7. Light `x402` Endpoint Design (Sepolia Native)

External AI agents and hackathon demos can pay per query for curated Doom/Bloom Polymarket thesis intelligence without accounts or API keys.

### Protocol Sequence
```mermaid
sequenceDiagram
    participant Caller as External Agent / UI Client
    participant API as Railway: GET /api/x402/thesis
    participant Sepolia as Ethereum Sepolia (11155111)
    participant DB as Supabase (x402_receipts)

    Caller->>API: GET /api/x402/thesis?topic=Trump&stance=doom
    API-->>Caller: 402 Payment Required (eip155:11155111, Sepolia USDC 100000 to BloxchainAccount)
    Caller->>Sepolia: USDC.transfer(BloxchainAccount, 100000)
    Sepolia-->>Caller: txHash
    Caller->>API: GET /api/x402/thesis with X-PAYMENT base64(txHash, 11155111, payer)
    API->>DB: Check txHash not previously spent
    API->>Sepolia: Verify Transfer event to BloxchainAccount >= 100000
    API->>DB: Insert txHash into x402_receipts
    API-->>Caller: 200 OK (thesis, markets[], rationale, seekoor.doombloom.eth)
```

- **Why Sepolia-native `x402`:** Avoids Base Sepolia/Hedera facilitator cross-chain mismatches while still proving machine-to-machine HTTP `402` payment verification with fees landing directly inside the **Shared Bloxchain Governed Account**.

---

## 8. Supabase Postgres Schema

```sql
-- 1. User thesis runs triggered by deposits
create table theses (
  id uuid primary key default gen_random_uuid(),
  onchain_thesis_id text unique not null, -- bytes32 hex
  user_address text not null,
  topic text not null,
  stance text not null check (stance in ('doom', 'bloom')),
  deposit_token text not null,
  deposit_amount_raw text not null,
  deposit_tx_hash text not null,
  swap_tx_hash text,
  position_tx_hash text,
  status text not null default 'queued', -- queued | analyzing | swapping | active | settled | failed
  created_at timestamptz not null default now()
);

-- 2. Individual simulated Polymarket positions
create table positions (
  id uuid primary key default gen_random_uuid(),
  thesis_id uuid references theses(id) on delete cascade,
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
  status text not null default 'OPEN', -- OPEN | WON | LOST
  payout_usdc numeric default 0,
  settlement_tx_hash text,
  updated_at timestamptz not null default now()
);

-- 3. Live agent reasoning, Bloxchain Allowed/Rejected txs & A2A activity
create table agent_logs (
  id uuid primary key default gen_random_uuid(),
  thesis_id uuid references theses(id) on delete set null,
  agent_role text not null check (agent_role in ('scout', 'critic', 'trader', 'warden')),
  event_type text not null, -- gamma_scan | llm_mapping | critic_audit | uniswap_swap | bloxchain_allowed | bloxchain_rejected | settlement | x402_paid
  message text not null,
  tx_hash text,
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 4. Replay protection for light x402 endpoint
create table x402_receipts (
  tx_hash text primary key,
  payer_address text not null,
  amount_raw text not null,
  topic text not null,
  stance text not null,
  created_at timestamptz not null default now()
);
```

Enable **Supabase Realtime** on `theses`, `positions`, and `agent_logs`.

---

## 9. Railway HTTP & A2A API Surface (`apps/agents`)

| Method & Route | Purpose |
| :--- | :--- |
| `GET /health` | Railway healthcheck + Sepolia RPC & Bloxchain balance status. |
| `POST /api/theses` | Triggered after user's Sepolia deposit (or caught via on-chain `ThesisDeposited` listener); runs `scout` → `critic` → `trader` → `warden` auto-execute pipeline. |
| `POST /api/theses/:id/refresh` | Manually refreshes Polymarket Gamma API odds & P&L for a thesis. |
| `POST /api/demo/rogue-test` | Executes an intentional unwhitelisted Bloxchain call (`GuardController` reject demo), logs the reverted Sepolia tx hash & reason to `agent_logs`. |
| `POST /api/positions/:id/settle` | Demo/oracle settlement trigger: settles on `DoomBloomMarketSim.sol` and submits an ERC-8004 Reputation rating. |
| `GET /api/x402/thesis` | **Light `x402` endpoint:** returns `402 Payment Required` unless `X-PAYMENT` contains a valid, unspent Sepolia `USDC` transfer to the Bloxchain account. |
| `GET /agents/:role.json` | Canonical ERC-8004 `agentURI` metadata JSON for `scout`, `critic`, `trader`, and `warden`. |
| `POST /a2a/:role` | Lightweight A2A JSON endpoint allowing external agents (or the UI) to query agent status/capabilities. |
| `POST /mcp/:role` | Optional lightweight MCP JSON-RPC endpoint matching ENSIP-26 `agent-endpoint[mcp]`. |

---

## 10. Monorepo Directory Structure

```text
doomorbloom/
├── ARCHITECTURE.md
├── PLAN.md
├── README.md                    # Sponsor pointers (Uniswap contract/API lines, Bloxchain tx links, ENSv2 names)
├── FEEDBACK.md                  # Uniswap & Bloxchain developer feedback
├── package.json                 # pnpm workspace root
├── pnpm-workspace.yaml
├── apps/
│   ├── web/                     # Vercel: Next.js App Router + wagmi + viem + Tailwind
│   │   ├── src/app/
│   │   ├── src/components/      # DepositCard, LiveAgentFeed, PositionBasket, EnsDirectory, RogueActionDemo, X402Tester
│   │   └── src/lib/             # wagmi config, Supabase Realtime client, ENSv2 live resolver
│   └── agents/                  # Railway: TypeScript agent service
│       ├── src/index.ts         # HTTP server + deposit event watcher + 60s mark-to-market cron
│       ├── src/agents/          # scout.ts (Gamma + LLM), critic.ts (Risk & Polarity Audit), trader.ts (Uniswap + MetaTx), warden.ts (Broadcaster + Settlement + ERC-8004)
│       ├── src/lib/             # bloxchain.ts, uniswap.ts, polymarket.ts, ensv2.ts, erc8004.ts, x402.ts, supabase.ts
│       └── scripts/             # setup-bloxchain.ts, register-ensv2-erc8004.ts, verify-allowed-rejected.ts
└── packages/
    ├── contracts/               # Foundry project
    │   ├── src/                 # DoomBloomDepositGateway.sol, DoomBloomMarketSim.sol
    │   ├── test/                # Forge unit + fork tests
    │   └── script/              # Deploy.s.sol (deploys + seeds reserve swap/fund)
    └── shared/                  # Shared ABIs, Sepolia addresses.json, TypeScript DTOs & ENSv2 names
```

---

## 11. Environment Variables Summary

- **Vercel (`apps/web`):** `NEXT_PUBLIC_SEPOLIA_RPC_URL`, `NEXT_PUBLIC_RAILWAY_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_BLOXCHAIN_ACCOUNT`, `NEXT_PUBLIC_ENS_DOMAIN`
- **Railway (`apps/agents`):** `SEPOLIA_RPC_URL`, `TRADER_PRIVATE_KEY`, `WARDEN_PRIVATE_KEY`, `UNISWAP_API_KEY`, `LLM_API_KEY`, `LLM_BASE_URL` (`https://openrouter.ai/api/v1`), `LLM_MODEL` (`deepseek/deepseek-v4.1-flash-1017`), `LLM_REASONING_EFFORT` (`high`), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `BLOXCHAIN_ACCOUNT_ADDRESS`, `ENS_DOMAIN`
- **Local Scripts / Foundry (`packages/contracts`):** `SEPOLIA_RPC_URL`, `DEPLOYER_PRIVATE_KEY` *(owner key stays offline/local—never deployed to Railway or Vercel)*, `ETHERSCAN_API_KEY`
