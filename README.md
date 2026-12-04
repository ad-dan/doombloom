# DoomOrBloom

> Autonomous conviction-to-prediction-market agent fleet on Ethereum Sepolia (`eip155:11155111`).

## Live Links

- **Frontend (Vercel):** TBD
- **Agent Service (Railway):** TBD

## Monorepo Layout

- `apps/web` — Next.js App Router dashboard (`wagmi`, `viem`, Supabase Realtime, ENSv2 live resolution)
- `apps/agents` — Always-on TypeScript agent runtime (`scout` / `seekoor`, `critic` / `doomoor`, `trader` / `tradoor`, `warden` / `watchoor`, `x402` endpoint)
- `packages/contracts` — Foundry smart contracts (`DoomBloomDepositGateway`, `DoomBloomMarketSim`)
- `packages/shared` — Shared ABIs, Sepolia `addresses.json`, TypeScript DTOs, and ENSv2 names

## Sponsor Integrations

### Uniswap Foundation
- TBD (Contract, Sepolia pool, and Trading API line pointers)

### Bloxchain (ParticleCS)
- TBD (Shared Bloxchain Account, Allowed/Rejected Sepolia tx links)

### ENSv2 & ERC-8004
- TBD (Registered Sepolia `.eth` subnames, ENSIP-25/26 records, and ERC-8004 IDs)
