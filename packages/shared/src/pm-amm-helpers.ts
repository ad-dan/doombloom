/**
 * Predict @pm-amm/sdk market helpers: current state, exact swap quotes in all 6 directions,
 * and batched market reads.
 *
 * On-chain reserves are stored as of `lastAccrualTs`, and every swap first accrues
 * (L_eff = L_0 * sqrt(T - t)). `marketState()` rescales reserves to `now` and `quoteSwap()`
 * reproduces the on-chain swap math with the 2% USDC-leg fee included.
 */
import type { PublicKey } from '@solana/web3.js';
import type { LpPositionAccount, MarketAccount, PmAmmClient, SwapDirection } from '@pm-amm/sdk';
import {
  capitalPhi,
  expectedDailyLvr,
  i80f48ToNumber,
  lpPositionPnl,
  phi,
  poolValue,
  simulateLpDeposit,
} from '@pm-amm/sdk/math';

const FEE_BPS = 200; // 2% on the USDC leg; YES<->NO is free
const Z_CLAMP = 5.9; // the program clamps the sell-side z to +/- 5.9

export interface PmAmmMarketState {
  /** YES / NO reserves rescaled to `now` (raw 6-dp units). */
  x: number;
  y: number;
  lEff: number;
  /** YES price in [0, 1] (the winning side once resolved). */
  price: number;
  secondsLeft: number;
  expired: boolean;
  resolved: boolean;
  /** Market.winningSide: 0 = unresolved, 1 = YES, 2 = NO. */
  winner: 'yes' | 'no' | null;
}

const nowSecs = () => Math.floor(Date.now() / 1000);

/** State of a market as the program would see it at `now` (after accrual). */
export function marketState(m: MarketAccount, now = nowSecs()): PmAmmMarketState {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const secondsLeft = Math.max(endTs - now, 0);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = i80f48ToNumber(m.reserveYes) * scale;
  const y = i80f48ToNumber(m.reserveNo) * scale;
  const winner = m.winningSide === 1 ? 'yes' : m.winningSide === 2 ? 'no' : null;
  const price = winner ? (winner === 'yes' ? 1 : 0) : lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return {
    x,
    y,
    lEff,
    price,
    secondsLeft,
    expired: secondsLeft === 0,
    resolved: m.resolved,
    winner,
  };
}

const base = (u: number) => u * capitalPhi(u) + phi(u);

function solveU(f: (u: number) => number, target: number, increasing: boolean): number {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const xFromY = (y: number, L: number) => y - L * solveU(base, y / L, true);
const yFromX = (x: number, L: number) => {
  const u = solveU((v) => base(v) - v, x / L, false);
  return x + u * L;
};

function curveOut(s: PmAmmMarketState, dir: SwapDirection, dIn: number): number {
  const { x, y, lEff: L } = s;
  const clampZ = (z: number) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (dir) {
    case 'usdcToYes':
      return dIn + (x - xFromY(y + dIn, L));
    case 'usdcToNo':
      return dIn + (y - yFromX(x + dIn, L));
    case 'yesToUsdc':
      return y - L * base(clampZ((y - x - dIn) / L));
    case 'noToUsdc': {
      const z = clampZ((y - x + dIn) / L);
      return x - L * (base(z) - z);
    }
    case 'yesToNo':
      return y - yFromX(x + dIn, L);
    case 'noToYes':
      return x - xFromY(y + dIn, L);
  }
}

export interface SwapQuote {
  /** What the user receives, raw 6-dp units (net of the 2% fee). */
  out: number;
  /** Fee charged on the USDC leg, raw units. */
  fee: number;
  /** out / amountIn. */
  avgPrice: number;
}

/**
 * Exact quote for `client.ix.swap` / `client.send.swap`.
 * `amountIn` is in raw 6-dp micro-units (5_000_000 = 5 mUSDC or 5 shares).
 */
export function quoteSwap(
  m: MarketAccount,
  direction: SwapDirection,
  amountIn: number,
  now = nowSecs(),
): SwapQuote {
  const s = marketState(m, now);
  if (s.resolved || s.expired) throw new Error('market is resolved or expired: no swaps');
  const usdcIn = direction === 'usdcToYes' || direction === 'usdcToNo';
  const usdcOut = direction === 'yesToUsdc' || direction === 'noToUsdc';
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10_000) : 0;
  const gross = Math.max(Math.floor(curveOut(s, direction, amountIn - feeIn)), 0);
  const feeOut = usdcOut ? Math.floor((gross * FEE_BPS) / 10_000) : 0;
  const out = gross - feeOut;
  return { out, fee: feeIn + feeOut, avgPrice: amountIn > 0 ? out / amountIn : 0 };
}

/** `minOutput` for a swap with `slippageBps` tolerance (default 1%). */
export function minOutput(q: SwapQuote, slippageBps = 100): number {
  return Math.floor((q.out * (10_000 - slippageBps)) / 10_000);
}

/**
 * Read many markets in ONE RPC call. Returns null for addresses that aren't markets.
 */
export async function fetchMarkets(
  client: PmAmmClient,
  pdas: PublicKey[],
): Promise<(MarketAccount | null)[]> {
  const ns = client.program.account as unknown as {
    market: { fetchMultiple(a: PublicKey[]): Promise<(MarketAccount | null)[]> };
  };
  return ns.market.fetchMultiple(pdas);
}

/**
 * Read many LpPosition PDAs in ONE RPC call. Returns null for missing LP positions.
 */
export async function fetchLpPositions(
  client: PmAmmClient,
  pdas: PublicKey[],
): Promise<(LpPositionAccount | null)[]> {
  if (pdas.length === 0) return [];
  const ns = client.program.account as unknown as {
    lpPosition: { fetchMultiple(a: PublicKey[]): Promise<(LpPositionAccount | null)[]> };
  };
  return ns.lpPosition.fetchMultiple(pdas);
}

export {
  expectedDailyLvr,
  i80f48ToNumber,
  lpPositionPnl,
  poolValue,
  simulateLpDeposit,
};
