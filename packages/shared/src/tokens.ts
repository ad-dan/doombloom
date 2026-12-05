import { getAddress, type Address } from 'viem';
import { SEPOLIA_ADDRESSES } from './ens.js';
import type { SupportedCryptoAsset } from './types.js';

export const PROTOCOL_MIN_BET_USD = 0.5;

export const SUPPORTED_DEPOSIT_ASSETS: readonly SupportedCryptoAsset[] = [
  {
    symbol: 'ETH',
    name: 'Ethereum (Sepolia)',
    address: getAddress(SEPOLIA_ADDRESSES.tokens.weth),
    isNative: true,
    decimals: 18,
    supportsPermit: false,
    swapToUsdc: true,
  },
  {
    symbol: 'WETH',
    name: 'Wrapped Ether',
    address: getAddress(SEPOLIA_ADDRESSES.tokens.weth),
    isNative: false,
    decimals: 18,
    supportsPermit: false,
    swapToUsdc: true,
  },
  {
    symbol: 'USDC',
    name: 'USD Coin (Sepolia)',
    address: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
    isNative: false,
    decimals: 6,
    supportsPermit: true,
    swapToUsdc: false,
  },
  ...(SEPOLIA_ADDRESSES.extraTokens ?? []).map((t) => ({
    ...t,
    address: getAddress(t.address) as Address,
  })),
] as const;

export function findSupportedAssetBySymbol(symbol: string): SupportedCryptoAsset | undefined {
  const upper = symbol.trim().toUpperCase();
  return SUPPORTED_DEPOSIT_ASSETS.find((a) => a.symbol.toUpperCase() === upper);
}

export function findSupportedAssetByAddress(tokenAddress: string): SupportedCryptoAsset | undefined {
  const lower = tokenAddress.trim().toLowerCase();
  return SUPPORTED_DEPOSIT_ASSETS.find(
    (a) => !a.isNative && a.address.toLowerCase() === lower,
  );
}
