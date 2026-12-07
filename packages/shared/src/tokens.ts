import { SOLANA_ADDRESSES } from './solana.js';
import type { SupportedSolanaAsset } from './types.js';

export const PROTOCOL_MIN_BET_USD = 2;
export const PROTOCOL_MAX_BET_USD = 25;
export const PROTOCOL_MIN_STAN_USD = 2;
export const PROTOCOL_MAX_STAN_USD = 25;
export const STAN_SEED_FEE_USDC = 0; // Configurable minimum seed fee for spinning up new topic pools (0 for now)
export const USDC_DECIMALS = 6;
export const FAUCET_MINT_USDC_AMOUNT = 1_000;

export const SUPPORTED_SOLANA_ASSETS: readonly SupportedSolanaAsset[] = [
  {
    symbol: 'USDC',
    name: 'Devnet Test USDC',
    mint: SOLANA_ADDRESSES.mints.usdc,
    decimals: USDC_DECIMALS,
  },
  {
    symbol: 'SOL',
    name: 'Solana (Devnet)',
    mint: 'So11111111111111111111111111111111111111112',
    isNative: true,
    decimals: 9,
  },
] as const;

export function findSupportedAssetBySymbol(symbol: string): SupportedSolanaAsset | undefined {
  const upper = symbol.trim().toUpperCase();
  return SUPPORTED_SOLANA_ASSETS.find((a) => a.symbol.toUpperCase() === upper);
}
