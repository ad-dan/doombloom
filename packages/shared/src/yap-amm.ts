/**
 * Standalone off-chain static pm-AMM math & types for Doblo Yaps.
 * Uses Paradigm's Gaussian invariant: (y - x) * Phi((y - x)/L) + L * phi((y - x)/L) = y.
 * Completely independent of core Doblo markets/agents/Stan.
 */

export type YapAccessMode = 'open' | 'whitelisted';
export type YapDurationPreset = '1d' | '1w' | '1m';
export type YapStatus = 'OPEN' | 'RESOLVED_YES' | 'RESOLVED_NO' | 'VOID';
export type YapOutcome = 'YES' | 'NO' | 'VOID';
export type YapTradeAction = 'BUY_YES' | 'BUY_NO' | 'SELL_YES' | 'SELL_NO';

export const YAP_MIN_SEED_USD = 5;
export const YAP_MAX_SEED_USD = 500;
export const YAP_MIN_TRADE_USD = 0.5;
export const YAP_MAX_TRADE_USD = 250;
export const YAP_DEFAULT_FEE_BPS = 100; // 1% fee to creator LP

export const YAP_DURATION_SECONDS: Record<YapDurationPreset, number> = {
  '1d': 24 * 60 * 60,
  '1w': 7 * 24 * 60 * 60,
  '1m': 30 * 24 * 60 * 60,
};

export interface YapRecord {
  id: string;
  creator_address: string;
  question: string;
  access_mode: YapAccessMode;
  invite_code: string | null;
  duration_preset: YapDurationPreset;
  seed_liquidity_usdc: number;
  l_param: number;
  reserve_yes: number;
  reserve_no: number;
  yes_price: number;
  fee_bps: number;
  accrued_fees_usdc: number;
  volume_usdc: number;
  trade_count: number;
  status: YapStatus;
  resolved_outcome: YapOutcome | null;
  creator_payout_usdc: number;
  expires_at: string;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface YapPositionRecord {
  id: string;
  yap_id: string;
  wallet_address: string;
  yes_shares: number;
  no_shares: number;
  cost_basis_usdc: number;
  payout_usdc: number;
  settled: boolean;
  created_at: string;
  updated_at: string;
}

export interface YapTradeRecord {
  id: string;
  yap_id: string;
  wallet_address: string;
  action: YapTradeAction;
  usdc_amount: number;
  shares_amount: number;
  fee_usdc: number;
  avg_price: number;
  price_after: number;
  created_at: string;
}

export interface YapWhitelistRecord {
  yap_id: string;
  wallet_address: string;
  added_by: 'creator' | 'invite_link';
  created_at: string;
}

export interface YapWithContext extends YapRecord {
  user_position: YapPositionRecord | null;
  is_whitelisted: boolean;
  whitelist_count: number;
}

// ---------------------------------------------------------------------------
// Pure Gaussian pm-AMM math (static L, works in browser & Node)
// ---------------------------------------------------------------------------

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const SQRT_2 = Math.SQRT2;
const Z_CLAMP = 5.9;

/** Standard normal PDF phi(z). */
export function yapNormalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / SQRT_2PI;
}

/** Error function approximation (Abramowitz & Stegun 7.1.26, max error 1.5e-7). */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t);
  const y = 1 - poly * Math.exp(-ax * ax);
  return sign * y;
}

/** Standard normal CDF Phi(z). */
export function yapNormalCdf(z: number): number {
  return 0.5 * (1 + erf(z / SQRT_2));
}

function baseB(u: number): number {
  return u * yapNormalCdf(u) + yapNormalPdf(u);
}

function baseC(u: number): number {
  return baseB(u) - u;
}

function solveMonotone(fn: (u: number) => number, target: number, increasing: boolean): number {
  let lo = -35;
  let hi = 35;
  for (let i = 0; i < 120; i++) {
    const mid = (lo + hi) / 2;
    const val = fn(mid);
    if (increasing ? val < target : val > target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

export interface YapPoolState {
  reserveYes: number;
  reserveNo: number;
  lParam: number;
  feeBps: number;
}

/** Initialize a 50/50 static pm-AMM pool with `seedUsdc` collateral. */
export function initYapPool(seedUsdc: number, feeBps = YAP_DEFAULT_FEE_BPS): YapPoolState {
  return {
    reserveYes: seedUsdc,
    reserveNo: seedUsdc,
    lParam: seedUsdc * SQRT_2PI,
    feeBps,
  };
}

/** Spot YES probability in [0, 1]. */
export function yapSpotYesPrice(pool: Pick<YapPoolState, 'reserveYes' | 'reserveNo' | 'lParam'>): number {
  if (pool.lParam <= 0) return 0.5;
  const z = (pool.reserveNo - pool.reserveYes) / pool.lParam;
  return Math.max(0.001, Math.min(0.999, yapNormalCdf(z)));
}

export interface YapTradeQuote {
  action: YapTradeAction;
  usdcAmount: number;
  sharesAmount: number;
  feeUsdc: number;
  avgPrice: number;
  priceBefore: number;
  priceAfter: number;
  nextReserveYes: number;
  nextReserveNo: number;
}

/**
 * Quote a trade against a static pm-AMM pool.
 * - For BUY_YES / BUY_NO: `inputAmount` is USDC spent (gross, fee deducted before swap).
 * - For SELL_YES / SELL_NO: `inputAmount` is shares sold (fee deducted from USDC received).
 */
export function quoteYapTrade(
  pool: YapPoolState,
  action: YapTradeAction,
  inputAmount: number,
): YapTradeQuote {
  if (!Number.isFinite(inputAmount) || inputAmount <= 0) {
    throw new Error('Trade amount must be greater than zero.');
  }
  const { reserveYes: x, reserveNo: y, lParam: L, feeBps } = pool;
  const priceBefore = yapSpotYesPrice(pool);
  const feeRate = feeBps / 10_000;

  if (action === 'BUY_YES') {
    const feeUsdc = inputAmount * feeRate;
    const netIn = inputAmount - feeUsdc;
    const newY = y + netIn;
    const u = solveMonotone(baseB, newY / L, true);
    const newX = Math.max(0, newY - L * u);
    const sharesOut = netIn + (x - newX);
    const priceAfter = Math.max(0.001, Math.min(0.999, yapNormalCdf(u)));
    return {
      action,
      usdcAmount: inputAmount,
      sharesAmount: Math.max(0, sharesOut),
      feeUsdc,
      avgPrice: sharesOut > 0 ? inputAmount / sharesOut : priceBefore,
      priceBefore,
      priceAfter,
      nextReserveYes: newX,
      nextReserveNo: newY,
    };
  }

  if (action === 'BUY_NO') {
    const feeUsdc = inputAmount * feeRate;
    const netIn = inputAmount - feeUsdc;
    const newX = x + netIn;
    const u = solveMonotone(baseC, newX / L, false);
    const newY = Math.max(0, newX + L * u);
    const sharesOut = netIn + (y - newY);
    const priceAfter = Math.max(0.001, Math.min(0.999, yapNormalCdf(u)));
    return {
      action,
      usdcAmount: inputAmount,
      sharesAmount: Math.max(0, sharesOut),
      feeUsdc,
      avgPrice: sharesOut > 0 ? inputAmount / sharesOut : 1 - priceBefore,
      priceBefore,
      priceAfter,
      nextReserveYes: newX,
      nextReserveNo: newY,
    };
  }

  if (action === 'SELL_YES') {
    const z = Math.max(-Z_CLAMP, Math.min(Z_CLAMP, (y - x - inputAmount) / L));
    const newY = Math.max(0, L * baseB(z));
    const grossUsdc = Math.max(0, y - newY);
    const newX = Math.max(0, newY - L * z);
    const feeUsdc = grossUsdc * feeRate;
    const netUsdc = Math.max(0, grossUsdc - feeUsdc);
    const priceAfter = Math.max(0.001, Math.min(0.999, yapNormalCdf(z)));
    return {
      action,
      usdcAmount: netUsdc,
      sharesAmount: inputAmount,
      feeUsdc,
      avgPrice: inputAmount > 0 ? netUsdc / inputAmount : priceBefore,
      priceBefore,
      priceAfter,
      nextReserveYes: newX,
      nextReserveNo: newY,
    };
  }

  // SELL_NO
  const z = Math.max(-Z_CLAMP, Math.min(Z_CLAMP, (y - x + inputAmount) / L));
  const newX = Math.max(0, L * baseC(z));
  const grossUsdc = Math.max(0, x - newX);
  const newY = Math.max(0, newX + L * z);
  const feeUsdc = grossUsdc * feeRate;
  const netUsdc = Math.max(0, grossUsdc - feeUsdc);
  const priceAfter = Math.max(0.001, Math.min(0.999, yapNormalCdf(z)));
  return {
    action,
    usdcAmount: netUsdc,
    sharesAmount: inputAmount,
    feeUsdc,
    avgPrice: inputAmount > 0 ? netUsdc / inputAmount : 1 - priceBefore,
    priceBefore,
    priceAfter,
    nextReserveYes: newX,
    nextReserveNo: newY,
  };
}
