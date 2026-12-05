# Developer Feedback — DoomOrBloom

- **Project:** DoomOrBloom (Autonomous Conviction-to-Prediction-Market Agent Fleet)
- **Repository:** https://github.com/ad-dan/doombloom
- **Live App:** https://doomorbloom.vercel.app
- **Network:** Ethereum Sepolia (`eip155:11155111`)

---

## 1. Uniswap Trading API & Sepolia Liquidity

### Integration Summary
- **API & Headers:** Uniswap Trading API (`https://trade-api.gateway.uniswap.org/v1/quote` and `/v1/swap`) with `x-permit2-disabled: true` and `X-Agent-Info` (`{"agent_id":"zoomer.doombloom.eth","decision_origin":"autonomous"}`) — [`apps/agents/src/lib/uniswap.ts#L4-L124`](apps/agents/src/lib/uniswap.ts#L4-L124)
- **Agent Execution Path:** `swapDepositTokenToUsdc` quotes `WETH` → Sepolia `USDC`, checks/approves allowance through Bloxchain `GuardController`, and executes the swap calldata from the governed smart account — [`apps/agents/src/agents/trader.ts#L152-L255`](apps/agents/src/agents/trader.ts#L152-L255)
- **Sepolia Addresses & Proof Txs:**
  - `permit2DisabledProxy`: `0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9`
  - `UniversalRouter`: `0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3`
  - `WETH`: `0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14`
  - `USDC`: `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`
  - Reserve Swap Tx: [`0x0f20c063f858983f4e9d6f54126a74c24b152efe67fbee44454db10c6229364c`](https://sepolia.etherscan.io/tx/0x0f20c063f858983f4e9d6f54126a74c24b152efe67fbee44454db10c6229364c)
  - Guarded Agent Swap Tx: [`0x171d66a8129f7e7a7455bc0d282dea0368dc611418ef41b7dfcfb75329772972`](https://sepolia.etherscan.io/tx/0x171d66a8129f7e7a7455bc0d282dea0368dc611418ef41b7dfcfb75329772972)

### What Worked Well
- **`x-permit2-disabled: true` unlocked smart-account execution:** Because our autonomous `trader` agent executes swaps from a Bloxchain `BasicAccount` smart contract rather than an EOA, Permit2 off-chain signatures are awkward/unsupported in standard flows. Disabling Permit2 via header let the governed account use standard `ERC20.approve()` + router execution cleanly.
- **`X-Agent-Info` telemetry header:** Easy to attach agent identity (`zoomer.doombloom.eth`) and `decision_origin: "autonomous"` alongside standard REST requests without extra SDK boilerplate.
- **Live Sepolia `WETH`/`USDC` routing:** Once configured with the Circle Sepolia `USDC` (`0x1c7D...7238`) token address, quotes and on-chain swaps executed reliably.

### Friction Points & Suggestions
1. **Inconsistent `/v1/quote` vs. `/v1/swap` transaction payload shape:**
   - In [`apps/agents/src/lib/uniswap.ts#L91-L114`](apps/agents/src/lib/uniswap.ts#L91-L114), `/v1/quote` may return `swapTransaction` directly or return only a `quote` object, requiring a follow-up `POST /v1/swap` call (`simulateTransaction: false`) to obtain `swap.{to, data, value}`.
   - *Suggestion:* Document clearly when `swapTransaction` is omitted from `/v1/quote`, or provide a single flag (e.g. `includeCalldata: true`) for deterministic one-shot quote+calldata responses for autonomous agents.
2. **Router target & selector predictability for smart-account guardrails:**
   - Smart accounts with strict target + 4-byte selector allowlists (like Bloxchain `GuardController`) must whitelist routers *before* runtime. With `x-permit2-disabled: true`, it was not immediately obvious from docs whether calls route to `permit2DisabledProxy` (`execute(address,address,uint256,bytes,bytes[],uint256)`) or `UniversalRouter` (`execute(bytes,bytes[],uint256)`), so we had to whitelist both in [`apps/agents/src/lib/bloxchain.ts#L80-L91`](apps/agents/src/lib/bloxchain.ts#L80-L91).
   - *Suggestion:* Publish a canonical per-chain matrix of router addresses and function selectors returned when `x-permit2-disabled: true` is active.
3. **Testnet liquidity depth & slippage defaults:**
   - On Sepolia, thin pool depth meant we needed a generous `slippageTolerance: 5` and explicit on-chain `USDC` balance-delta checks (`usdcAfter - usdcBefore`) rather than trusting quoted amounts 1:1 ([`apps/agents/src/agents/trader.ts#L174-L254`](apps/agents/src/agents/trader.ts#L174-L254)).
   - *Suggestion:* Surface a clearer testnet liquidity warning or effective price-impact field in `/v1/quote` responses when routing on Sepolia.

---

## 2. Bloxchain SDK & Contracts (ParticleCS)

### Integration Summary
- **Packages Used:** `@bloxchain/contracts` (`2.0.0`, via `official-deployed-addresses.json`) and `@bloxchain/sdk` (`2.0.2`)
- **Modules:** `BasicFactory`, `GuardController`, `RuntimeRBAC`, `MetaTransactionBuilder`, `MetaTransactionSigner`, `EngineBlox`, `flowReadiness`, `explainError`
- **Key Integration Files:**
  - Bloxchain client, guarded specs & meta-tx helpers: [`apps/agents/src/lib/bloxchain.ts`](apps/agents/src/lib/bloxchain.ts)
  - Idempotent Sepolia account cloning, `GuardController` whitelist & `RuntimeRBAC` setup: [`apps/agents/scripts/setup-bloxchain.ts`](apps/agents/scripts/setup-bloxchain.ts)
  - Allowed + rejected verification script: [`apps/agents/scripts/verify-allowed-rejected.ts`](apps/agents/scripts/verify-allowed-rejected.ts)
  - Live UI/API rogue-action demo handler: [`apps/agents/src/agents/warden.ts#L1435-L1522`](apps/agents/src/agents/warden.ts#L1435-L1522)
- **Sepolia Addresses & Proof Txs:**
  - Shared Governed Account (`BasicAccount` clone): [`0xb5744D57471b132Cbbce8E6969eD1673C2eF95B6`](https://sepolia.etherscan.io/address/0xb5744D57471b132Cbbce8E6969eD1673C2eF95B6)
  - Clone Tx: [`0x9e9c9283ee3c171d7c9f3e1096af81c3011a39dd08f16ae3ef88661b83c9e857`](https://sepolia.etherscan.io/tx/0x9e9c9283ee3c171d7c9f3e1096af81c3011a39dd08f16ae3ef88661b83c9e857)
  - Allowed Meta-Tx (`DoomBloomMarketSim.openPositions`): [`0x33757f1e94b7cc4d456a212582f5d40aa513f7af333ff4468dfe0201a075370b`](https://sepolia.etherscan.io/tx/0x33757f1e94b7cc4d456a212582f5d40aa513f7af333ff4468dfe0201a075370b)
  - Rejected Rogue Tx (`TargetNotWhitelisted` revert): [`0xda8911efd97757d8c346517df7f41f03aed0538ef43c5aefb44f58463e9236c9`](https://sepolia.etherscan.io/tx/0xda8911efd97757d8c346517df7f41f03aed0538ef43c5aefb44f58463e9236c9)

### What Worked Well
- **Official registry & type safety:** `resolveOfficialNetwork` + `assertNetworkIsOfficial` + `getOfficialBasicMint` reading `@bloxchain/contracts/official-deployed-addresses.json` eliminated hardcoded factory/definition address drift on Sepolia (`11155111`).
- **Clear on-chain policy enforcement:** Attempting an unwhitelisted `transfer()` to `0x0000...dEaD` reverted deterministically on-chain with `TargetNotWhitelisted(0x000000000000000000000000000000000000dEaD, 0xa9059cbb)`, and `explainError` decoded custom `EngineBlox` errors cleanly.
- **Built-in diagnostics:** `flowReadiness` + `formatFlowReadiness` ([`setup-bloxchain.ts#L471-L487`](apps/agents/scripts/setup-bloxchain.ts#L471-L487)) and `waitForTransactionAndAssertInner` ([`bloxchain.ts#L332-L334`](apps/agents/src/lib/bloxchain.ts#L332-L334)) caught permission misconfigurations and inner execution failures immediately.

### Friction Points & Suggestions
1. **Non-obvious handler-selector permissions in `RuntimeRBAC`:**
   - Granting `TRADER_ROLE` permission on external target selectors (`approve`, `execute`, `openPositionsFromBalance`, etc.) was not enough on its own—`TRADER_ROLE` also needed explicit `ADD_FUNCTION_TO_ROLE` grants on `GuardController`'s own handler selectors (`REQUEST_AND_APPROVE_EXECUTION_SELECTOR` and `EXECUTE_WITH_TIMELOCK_SELECTOR`) in [`apps/agents/scripts/setup-bloxchain.ts#L387-L411`](apps/agents/scripts/setup-bloxchain.ts#L387-L411).
   - *Suggestion:* Provide an SDK preset helper (e.g., `grantGuardedExecutionRole(...)`) that wires both the handler selectors and target function selectors together, or document this requirement prominently in the RBAC quickstart.
2. **Minimum 1-day `timeLockPeriodSec` vs. autonomous agent execution:**
   - `BasicFactory.cloneBlox` enforces a 1–90 day `timeLockPeriodSec` (`86_400n` sec minimum in [`setup-bloxchain.ts#L196`](apps/agents/scripts/setup-bloxchain.ts#L196)). For real-time autonomous agents, waiting 24h per trade is impractical, so instant execution depends entirely on the `MetaTransactionSigner` + `BROADCASTER_ROLE` (`requestAndApproveExecution`) pattern.
   - *Suggestion:* Call out this architecture upfront in the agent/automation guide ("use `MetaTransactionSigner` + `BROADCASTER_ROLE` for instant policy-checked execution; `executeWithTimeLock` is for delayed governance").
3. **Raw digest signing requirement (`MetaTransactionSigner`):**
   - `MetaTransactionSigner.createSignedMetaTransactionForNew` signs the raw on-chain EIP-712 contract digest rather than an EIP-191 `personal_sign` message ([`bloxchain.ts#L237-L276`](apps/agents/src/lib/bloxchain.ts#L237-L276)). Developers wiring custom wallet adapters or hardware/KMS signers can easily hit invalid-signature reverts if they default to `signMessage`.
   - *Suggestion:* Add an explicit note and signer adapter example for Viem / KMS / browser wallets in the `MetaTransactionSigner` docs.
4. **RPC read-after-write nonce lag & batch sizing:**
   - On load-balanced Sepolia RPCs, querying `getSignerNonce` immediately before `requestAndApproveExecution` caused intermittent `InvalidNonce` simulation failures, requiring `waitForSignerNonce` + `sendWithNonceRetry` ([`bloxchain.ts#L282-L314`](apps/agents/src/lib/bloxchain.ts#L282-L314)).
   - Large `GuardController` / `RuntimeRBAC` setup batches and multi-bet position calls also required chunking (`chunkSize: 5` with `gas: 35_000_000n` in [`setup-bloxchain.ts#L448-L464`](apps/agents/scripts/setup-bloxchain.ts#L448-L464) and `MAX_BETS_PER_TX = 2` in [`trader.ts#L496`](apps/agents/src/agents/trader.ts#L496)), plus `simulationMode: 'warn-only'` during `cloneBlox` ([`setup-bloxchain.ts#L198`](apps/agents/scripts/setup-bloxchain.ts#L198)).
   - *Suggestion:* Built-in nonce-sync retry options on `requestAndApproveExecution` and clearer recommended batch-size/gas limits in SDK docs would save builders significant debugging time.

---

## 3. ENSv2 & ERC-8004 (Optional)

### Integration Summary
- **Stack:** `@ensdomains/ensjs` (`5.4.0`, `public/v2` + `wallet/v2`) on Ethereum Sepolia (`doombloom.eth` subregistry `0xC45801078536D283396a879C190Ef69DC6D31F64`) paired with ERC-8004 Identity (`0x8004A818BFB912233c491871b3d84c89A494BD9e`) and Reputation (`0x8004B663056A597Dffe9eCcC1965A193B7388713`) registries.
- **Key Files:** [`apps/agents/scripts/register-ensv2-erc8004.ts`](apps/agents/scripts/register-ensv2-erc8004.ts), [`apps/agents/src/lib/ensv2.ts`](apps/agents/src/lib/ensv2.ts), [`packages/shared/src/ens.ts`](packages/shared/src/ens.ts), and [`apps/web/src/components/EnsDirectory.tsx`](apps/web/src/components/EnsDirectory.tsx).

### Quick Notes
- **What worked well:** `getRecords` + `getOwner` + `getResolver` cleanly resolved ENSIP-25 (`agent-registration[...]`) and ENSIP-26 (`agent-endpoint[a2a]`, `agent-endpoint[mcp]`, `agent-endpoint[x402]`, `agent-context`) records live from Sepolia without custom ABIs or mocks ([`ensv2.ts#L56-L105`](apps/agents/src/lib/ensv2.ts#L56-L105)).
- **Friction / suggestion:** Subregistry provisioning took a 3-tx sequence (`deploySubregistry` → `ProxyDeployed` log parsing → `setSubregistry` → `setParent`), plus manual `encodeRoleBitmap` permissions and clamping `subnameExpiry` to `parentExpiry` ([`register-ensv2-erc8004.ts#L140-L212`](apps/agents/scripts/register-ensv2-erc8004.ts#L140-L212)). A higher-level `createAndAttachSubregistry` helper in `@ensdomains/ensjs` would simplify onboarding.

