/**
 * Kalshi public Trade API v2 client for read-only prediction market discovery,
 * live YES/NO quotes, and automated settlement status lookups.
 *
 * Uses Kalshi's unauthenticated public election/markets endpoint
 * (`https://api.elections.kalshi.com/trade-api/v2`, overrideable via `KALSHI_API_BASE_URL`).
 */

export const KALSHI_DEFAULT_BASE_URL = 'https://api.elections.kalshi.com/trade-api/v2';

export interface KalshiNormalizedMarket {
  conditionId: string;
  ticker: string;
  eventTicker: string;
  slug: string;
  question: string;
  eventTitle: string;
  category: string;
  yesPrice: number;
  noPrice: number;
  liquidity: number;
  volume24hr: number;
  endDate: string | null;
  active: boolean;
  closed: boolean;
  result: 'yes' | 'no' | null;
}

export interface KalshiMarketQuote {
  ticker: string;
  conditionId: string;
  yesPrice: number;
  noPrice: number;
  active: boolean;
  closed: boolean;
  result: 'yes' | 'no' | null;
  status: string;
}

interface RawKalshiMarket {
  ticker?: string;
  event_ticker?: string;
  title?: string;
  subtitle?: string;
  yes_sub_title?: string;
  market_type?: string;
  status?: string;
  result?: string;
  last_price_dollars?: string | number;
  yes_bid_dollars?: string | number;
  yes_ask_dollars?: string | number;
  previous_price_dollars?: string | number;
  open_interest_fp?: string | number;
  volume_24h_fp?: string | number;
  volume_fp?: string | number;
  close_time?: string;
  expected_expiration_time?: string;
  rules_primary?: string;
}

interface RawKalshiEvent {
  event_ticker?: string;
  title?: string;
  category?: string;
  markets?: RawKalshiMarket[];
}

function getKalshiBaseUrl(): string {
  return (process.env.KALSHI_API_BASE_URL?.trim() || KALSHI_DEFAULT_BASE_URL).replace(/\/+$/, '');
}

function toNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') {
    const parsed = Number.parseFloat(v);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function deriveKalshiYesPrice(raw: RawKalshiMarket): number | null {
  const bid = toNum(raw.yes_bid_dollars);
  const ask = toNum(raw.yes_ask_dollars);
  const last = toNum(raw.last_price_dollars);
  const prev = toNum(raw.previous_price_dollars);

  let p = 0;
  if (bid > 0 && ask > 0 && ask >= bid) {
    p = (bid + ask) / 2;
  } else if (last > 0) {
    p = last;
  } else if (prev > 0) {
    p = prev;
  } else {
    return null;
  }

  if (!Number.isFinite(p) || p < 0.02 || p > 0.98) return null;
  return Number(p.toFixed(4));
}

function parseKalshiResult(raw: RawKalshiMarket): 'yes' | 'no' | null {
  const r = String(raw.result ?? '').trim().toLowerCase();
  if (r === 'yes') return 'yes';
  if (r === 'no') return 'no';
  return null;
}

function buildKalshiQuestion(raw: RawKalshiMarket, eventTitle: string): string {
  const title = (raw.title ?? '').trim();
  const yesSub = (raw.yes_sub_title ?? '').trim();
  if (title && yesSub && !title.toLowerCase().includes(yesSub.toLowerCase()) && yesSub.length <= 40) {
    return `${title} (${yesSub})`;
  }
  return title || eventTitle;
}

export function normalizeKalshiMarket(
  raw: RawKalshiMarket,
  eventMeta: { eventTicker?: string; eventTitle?: string; category?: string } = {},
): KalshiNormalizedMarket | null {
  const ticker = (raw.ticker ?? '').trim();
  if (!ticker) return null;
  // Skip synthetic multi-leg combo/parlay tickers
  if (ticker.startsWith('KXMV')) return null;
  if (raw.market_type && raw.market_type !== 'binary') return null;

  const status = String(raw.status ?? '').toLowerCase();
  if (status !== 'active' && status !== 'open') return null;

  const yesPrice = deriveKalshiYesPrice(raw);
  if (yesPrice === null) return null;

  const eventTitle = (eventMeta.eventTitle ?? '').trim();
  const question = buildKalshiQuestion(raw, eventTitle);
  if (!question || question.length < 10) return null;

  const liquidity = toNum(raw.open_interest_fp);
  const volume24hr = toNum(raw.volume_24h_fp ?? raw.volume_fp);
  const endDate = raw.expected_expiration_time || raw.close_time || null;

  return {
    conditionId: `kalshi:${ticker}`,
    ticker,
    eventTicker: (raw.event_ticker ?? eventMeta.eventTicker ?? '').trim(),
    slug: ticker.toLowerCase(),
    question,
    eventTitle,
    category: (eventMeta.category ?? 'Markets').trim(),
    yesPrice,
    noPrice: Number((1 - yesPrice).toFixed(4)),
    liquidity,
    volume24hr,
    endDate,
    active: true,
    closed: false,
    result: parseKalshiResult(raw),
  };
}

let cachedKalshiCatalog: { markets: KalshiNormalizedMarket[]; fetchedAt: number } | null = null;
const KALSHI_CATALOG_TTL_MS = 5 * 60 * 1000;

export async function fetchOpenKalshiMarkets(limitEvents = 80): Promise<KalshiNormalizedMarket[]> {
  if (
    cachedKalshiCatalog &&
    Date.now() - cachedKalshiCatalog.fetchedAt < KALSHI_CATALOG_TTL_MS &&
    cachedKalshiCatalog.markets.length > 0
  ) {
    return cachedKalshiCatalog.markets;
  }

  const url = `${getKalshiBaseUrl()}/events?status=open&with_nested_markets=true&limit=${Math.min(
    200,
    Math.max(10, limitEvents),
  )}`;

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Kalshi /events failed (${res.status}): ${await res.text()}`);
  }

  const payload = (await res.json()) as { events?: RawKalshiEvent[] };
  const out: KalshiNormalizedMarket[] = [];
  const seen = new Set<string>();

  for (const ev of payload.events ?? []) {
    if (ev.event_ticker?.startsWith('KXMV')) continue;
    for (const m of ev.markets ?? []) {
      const normalized = normalizeKalshiMarket(m, {
        eventTicker: ev.event_ticker,
        eventTitle: ev.title,
        category: ev.category,
      });
      if (!normalized || seen.has(normalized.ticker)) continue;
      seen.add(normalized.ticker);
      out.push(normalized);
    }
  }

  out.sort((a, b) => b.volume24hr - a.volume24hr || b.liquidity - a.liquidity);
  cachedKalshiCatalog = { markets: out, fetchedAt: Date.now() };
  return out;
}

export async function searchKalshiMarkets(
  queries: string[],
  options: { limit?: number; minLiquidity?: number } = {},
): Promise<KalshiNormalizedMarket[]> {
  const limit = options.limit ?? 12;
  const minLiquidity = options.minLiquidity ?? 25;
  const catalog = await fetchOpenKalshiMarkets(100);

  const tokens = Array.from(
    new Set(
      queries
        .flatMap((q) => q.toLowerCase().split(/[^a-z0-9]+/))
        .filter((t) => t.length >= 3 || t === 'ai' || t === 'us' || t === 'uk' || t === 'ev'),
    ),
  );

  if (tokens.length === 0) {
    return catalog.filter((m) => m.liquidity >= minLiquidity).slice(0, limit);
  }

  const scored = catalog
    .filter((m) => m.liquidity >= minLiquidity)
    .map((m) => {
      const text = `${m.question} ${m.eventTitle} ${m.category} ${m.ticker}`.toLowerCase();
      let hits = 0;
      for (const tok of tokens) {
        if (text.includes(tok)) hits++;
      }
      const score =
        hits * 15 +
        Math.log10(Math.max(1, m.volume24hr) + 1) * 2 +
        Math.log10(Math.max(1, m.liquidity) + 1);
      return { market: m, hits, score };
    })
    .filter((item) => item.hits > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((s) => s.market);
}

/**
 * Fetches live quote and resolution status for a single Kalshi market ticker.
 * Used both for reference odds checks and automated Devnet settlement.
 */
export async function fetchKalshiMarketQuote(tickerOrConditionId: string): Promise<KalshiMarketQuote | null> {
  const ticker = tickerOrConditionId.replace(/^kalshi:/i, '').trim();
  if (!ticker) return null;

  const url = `${getKalshiBaseUrl()}/markets/${encodeURIComponent(ticker)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) return null;

  const json = (await res.json()) as { market?: RawKalshiMarket };
  const raw = json.market;
  if (!raw) return null;

  const status = String(raw.status ?? '').toLowerCase();
  const result = parseKalshiResult(raw);
  const closed =
    status === 'settled' || status === 'finalized' || status === 'closed' || result !== null;

  const derivedYes =
    result === 'yes' ? 1 : result === 'no' ? 0 : deriveKalshiYesPrice(raw) ?? 0.5;

  return {
    ticker,
    conditionId: `kalshi:${ticker}`,
    yesPrice: derivedYes,
    noPrice: Number((1 - derivedYes).toFixed(4)),
    active: status === 'active' || status === 'open',
    closed,
    result,
    status,
  };
}
