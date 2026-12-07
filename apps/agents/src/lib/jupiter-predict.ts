/**
 * Optional Jupiter Prediction Market API (`https://api.jup.ag/prediction/v1`) client.
 * Active only when `JUPITER_API_KEY` is configured; gracefully no-ops otherwise.
 * Provides read-only mainnet event/market discovery (Polymarket, Kalshi, BisonFi/Forecast)
 * and upstream resolution checks for mirroring onto Solana Devnet pm-AMM pools.
 */

export const JUPITER_PREDICTION_BASE_URL = 'https://api.jup.ag/prediction/v1';

export interface JupiterPredictNormalizedMarket {
  conditionId: string;
  marketId: string;
  provider: string;
  slug: string;
  question: string;
  eventTitle: string;
  yesPrice: number;
  noPrice: number;
  liquidity: number;
  volume24hr: number;
  endDate: string | null;
}

export interface JupiterPredictQuote {
  marketId: string;
  conditionId: string;
  yesPrice: number;
  noPrice: number;
  closed: boolean;
  result: 'yes' | 'no' | null;
}

export function isJupiterPredictConfigured(): boolean {
  return Boolean(process.env.JUPITER_API_KEY?.trim());
}

function getApiHeaders(): Record<string, string> {
  const key = process.env.JUPITER_API_KEY?.trim();
  if (!key) {
    throw new Error('JUPITER_API_KEY is not configured');
  }
  return {
    Accept: 'application/json',
    'x-api-key': key,
  };
}

function toNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function normalizePriceProb(raw: unknown): number | null {
  const n = toNum(raw);
  if (n <= 0) return null;
  // Jupiter Prediction API may report cents/micro-USD (e.g., 0..1 or 0..1_000_000)
  const prob = n > 1 ? (n > 100 ? n / 1_000_000 : n / 100) : n;
  if (!Number.isFinite(prob) || prob < 0.02 || prob > 0.98) return null;
  return Number(prob.toFixed(4));
}

export async function searchJupiterPredictMarkets(
  queries: string[],
  options: { limit?: number } = {},
): Promise<JupiterPredictNormalizedMarket[]> {
  if (!isJupiterPredictConfigured()) return [];

  const limit = options.limit ?? 10;
  const headers = getApiHeaders();
  const searchTerms = queries.slice(0, 3);
  const out = new Map<string, JupiterPredictNormalizedMarket>();

  const settled = await Promise.allSettled(
    searchTerms.map(async (q) => {
      const url = `${JUPITER_PREDICTION_BASE_URL}/events?filter=trending&includeMarkets=true&limit=25&q=${encodeURIComponent(
        q,
      )}`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        data?: Array<Record<string, unknown>>;
        events?: Array<Record<string, unknown>>;
      };
      return data.events ?? data.data ?? [];
    }),
  );

  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const ev of res.value) {
      const eventTitle = String(ev.title ?? ev.name ?? '').trim();
      const provider = String(ev.provider ?? 'jupiter').trim();
      const markets = Array.isArray(ev.markets) ? (ev.markets as Array<Record<string, unknown>>) : [];
      for (const m of markets) {
        const marketId = String(m.marketId ?? m.id ?? '').trim();
        const question = String(m.question ?? m.title ?? eventTitle).trim();
        if (!marketId || question.length < 10) continue;

        const pricing = (m.pricing ?? {}) as Record<string, unknown>;
        const yesPrice =
          normalizePriceProb(pricing.buyYesPriceUsd ?? m.yesPrice ?? m.yes_price) ?? 0.5;
        if (yesPrice < 0.02 || yesPrice > 0.98) continue;

        const condId = `jup:${marketId}`;
        if (out.has(condId)) continue;
        out.set(condId, {
          conditionId: condId,
          marketId,
          provider,
          slug: marketId,
          question,
          eventTitle,
          yesPrice,
          noPrice: Number((1 - yesPrice).toFixed(4)),
          liquidity: toNum(m.liquidityUsd ?? m.liquidity ?? ev.liquidity),
          volume24hr: toNum(m.volume24hUsd ?? m.volume ?? ev.volume),
          endDate: typeof m.closeTime === 'string' ? m.closeTime : typeof m.endDate === 'string' ? m.endDate : null,
        });
      }
    }
  }

  return Array.from(out.values()).slice(0, limit);
}

export async function fetchJupiterPredictMarketQuote(
  marketIdOrConditionId: string,
): Promise<JupiterPredictQuote | null> {
  if (!isJupiterPredictConfigured()) return null;
  const marketId = marketIdOrConditionId.replace(/^jup:/i, '').trim();
  if (!marketId) return null;

  const url = `${JUPITER_PREDICTION_BASE_URL}/markets/${encodeURIComponent(marketId)}`;
  const res = await fetch(url, {
    headers: getApiHeaders(),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) return null;

  const raw = (await res.json()) as Record<string, unknown>;
  const market = (raw.market as Record<string, unknown> | undefined) ?? raw;
  const status = String(market.status ?? '').toLowerCase();
  const rawResult = String(market.result ?? market.winner ?? '').toLowerCase();
  const result: 'yes' | 'no' | null =
    rawResult === 'yes' ? 'yes' : rawResult === 'no' ? 'no' : null;
  const closed = status === 'resolved' || status === 'settled' || status === 'closed' || result !== null;

  const pricing = (market.pricing ?? {}) as Record<string, unknown>;
  const yesPrice =
    result === 'yes'
      ? 1
      : result === 'no'
        ? 0
        : normalizePriceProb(pricing.buyYesPriceUsd ?? market.yesPrice) ?? 0.5;

  return {
    marketId,
    conditionId: `jup:${marketId}`,
    yesPrice,
    noPrice: Number((1 - yesPrice).toFixed(4)),
    closed,
    result,
  };
}
