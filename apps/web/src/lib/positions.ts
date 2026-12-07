import type { PositionRecord, SolMarketRecord, ThesisRecord } from '@doomorbloom/shared';

export type ConvictionLifecycle = 'opening' | 'live' | 'partial' | 'closed' | 'settled' | 'failed';

export interface ConvictionSummary {
  thesis: ThesisRecord;
  legs: PositionRecord[];
  lifecycle: ConvictionLifecycle;
  investedUsd: number;
  openCollateralUsd: number;
  currentValueUsd: number;
  pnlUsd: number;
  pnlPct: number;
  openLegsCount: number;
  settledLegsCount: number;
}

export function getThesisFallbackStakeUsd(thesis: ThesisRecord): number {
  if (
    typeof thesis.amount_usd === 'number' &&
    Number.isFinite(thesis.amount_usd) &&
    thesis.amount_usd > 0
  ) {
    return thesis.amount_usd;
  }
  if (thesis.stake_usdc_raw) {
    const parsed = Number(thesis.stake_usdc_raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed / 1_000_000;
    }
  }
  return 0;
}

export function enrichPositionWithMarket(
  pos: PositionRecord,
  marketsByKey?: Map<string, SolMarketRecord>,
): PositionRecord {
  if (!marketsByKey) return pos;
  const market =
    (pos.market_pda ? marketsByKey.get(pos.market_pda) : undefined) ??
    (pos.market_id_hex ? marketsByKey.get(pos.market_id_hex) : undefined) ??
    (pos.condition_id ? marketsByKey.get(pos.condition_id) : undefined);

  if (!market) return pos;

  if (market.status === 'RESOLVED_YES' || market.status === 'RESOLVED_NO') {
    const winnerSide = market.status === 'RESOLVED_YES' ? 'YES' : 'NO';
    const won = pos.side === winnerSide;
    if (pos.status === 'OPEN') {
      return {
        ...pos,
        status: won ? 'WON' : 'LOST',
        current_price: won ? 1 : 0,
        payout_usdc: won ? Number(pos.shares || 0) : 0,
      };
    }
    return pos;
  }

  if (pos.status === 'OPEN') {
    const yes = Number(market.yes_price ?? 0.5);
    const livePrice = pos.side === 'YES' ? yes : 1 - yes;
    return {
      ...pos,
      current_price: livePrice,
    };
  }

  return pos;
}

export function summarizeConviction(
  thesis: ThesisRecord,
  allPositions: PositionRecord[],
  marketsByKey?: Map<string, SolMarketRecord>,
): ConvictionSummary {
  const legs = allPositions
    .filter((p) => p.thesis_id === thesis.id)
    .map((p) => enrichPositionWithMarket(p, marketsByKey));
  const legsCollateral = legs.reduce((sum, p) => sum + Number(p.collateral_usdc || 0), 0);
  const investedUsd = legsCollateral > 0 ? legsCollateral : getThesisFallbackStakeUsd(thesis);

  const openLegs = legs.filter((p) => p.status === 'OPEN');
  const openLegsCount = openLegs.length;
  const settledLegsCount = legs.length - openLegsCount;
  const openCollateralUsd = openLegs.reduce(
    (sum, p) => sum + Number(p.collateral_usdc || 0),
    0,
  );

  const currentValueUsd =
    legs.length > 0
      ? legs.reduce((sum, p) => {
          if (p.status === 'OPEN') {
            return sum + Number(p.shares || 0) * Number(p.current_price || 0);
          }
          return sum + Number(p.payout_usdc || 0);
        }, 0)
      : thesis.status === 'failed'
        ? 0
        : investedUsd;

  let lifecycle: ConvictionLifecycle;
  if (thesis.status === 'failed') {
    lifecycle = 'failed';
  } else if (thesis.status === 'settled' || (legs.length > 0 && openLegsCount === 0)) {
    lifecycle = legs.some((p) => p.status === 'CLOSED') ? 'closed' : 'settled';
  } else if (
    thesis.status === 'queued' ||
    thesis.status === 'analyzing' ||
    thesis.status === 'swapping' ||
    legs.length === 0
  ) {
    lifecycle = 'opening';
  } else if (settledLegsCount > 0 && openLegsCount > 0) {
    lifecycle = 'partial';
  } else {
    lifecycle = 'live';
  }

  const pnlUsd =
    lifecycle === 'opening' || lifecycle === 'failed' ? 0 : currentValueUsd - investedUsd;
  const pnlPct =
    lifecycle === 'opening' || lifecycle === 'failed' || investedUsd <= 0
      ? 0
      : (pnlUsd / investedUsd) * 100;

  return {
    thesis,
    legs,
    lifecycle,
    investedUsd,
    openCollateralUsd,
    currentValueUsd,
    pnlUsd,
    pnlPct,
    openLegsCount,
    settledLegsCount,
  };
}

export function isActiveConvictionLifecycle(lifecycle: ConvictionLifecycle): boolean {
  return lifecycle === 'opening' || lifecycle === 'live' || lifecycle === 'partial';
}
