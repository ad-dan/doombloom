export interface GammaMarket {
  id: string;
  conditionId: string;
  slug: string;
  eventSlug: string;
  question: string;
  description: string;
  outcomes: string[];
  yesPrice: number;
  noPrice: number;
  liquidity: number;
  volume24hr: number;
  active: boolean;
  closed: boolean;
  endDate: string | null;
}

export interface ParsedOutcomePrices {
  yesPrice: number;
  noPrice: number;
  outcomes: string[];
}

interface RawGammaMarket {
  id?: string | number;
  conditionId?: string;
  slug?: string;
  question?: string;
  description?: string;
  outcomes?: string | string[];
  outcomePrices?: string | Array<string | number>;
  liquidityNum?: number | string;
  liquidity?: number | string;
  volume24hr?: number | string;
  volumeNum?: number | string;
  active?: boolean;
  closed?: boolean;
  acceptingOrders?: boolean;
  endDate?: string;
}

interface RawGammaEvent {
  slug?: string;
  markets?: RawGammaMarket[];
}

const GAMMA_BASE_URL = 'https://gamma-api.polymarket.com';

function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function parseJsonStringArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Safely parses Polymarket's stringified `outcomes` and `outcomePrices` fields.
 */
export function parseOutcomePrices(
  rawOutcomes: unknown,
  rawOutcomePrices: unknown,
): ParsedOutcomePrices | null {
  const outcomes = parseJsonStringArray(rawOutcomes).map((v) => String(v));
  const prices = parseJsonStringArray(rawOutcomePrices).map((v) => toFiniteNumber(v));

  if (prices.length < 2) return null;

  let yesIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'yes');
  let noIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'no');

  // If binary outcomes are not literally named Yes/No, skip to avoid mislabeling polarity
  if (yesIdx === -1 || noIdx === -1) {
    return null;
  }

  const yesPrice = prices[yesIdx];
  const noPrice = prices[noIdx];
  if (
    !Number.isFinite(yesPrice) ||
    !Number.isFinite(noPrice) ||
    yesPrice <= 0 ||
    noPrice <= 0 ||
    yesPrice >= 1 ||
    noPrice >= 1
  ) {
    return null;
  }

  return { yesPrice, noPrice, outcomes };
}

function normalizeMarket(raw: RawGammaMarket, eventSlug = ''): GammaMarket | null {
  if (!raw.conditionId || !raw.slug || !raw.question) return null;
  if (raw.active === false || raw.closed === true || raw.acceptingOrders === false) return null;

  const parsed = parseOutcomePrices(raw.outcomes, raw.outcomePrices);
  if (!parsed) return null;

  // Must stay within DoomBloomMarketSim bounds (100..9900 bps -> 0.01..0.99); use 0.02..0.98 buffer
  if (
    parsed.yesPrice < 0.02 ||
    parsed.yesPrice > 0.98 ||
    parsed.noPrice < 0.02 ||
    parsed.noPrice > 0.98
  ) {
    return null;
  }

  const liquidity = toFiniteNumber(raw.liquidityNum ?? raw.liquidity);
  const volume24hr = toFiniteNumber(raw.volume24hr);

  return {
    id: String(raw.id ?? raw.conditionId),
    conditionId: raw.conditionId,
    slug: raw.slug,
    eventSlug: eventSlug || raw.slug,
    question: raw.question.trim(),
    description: (raw.description ?? '').trim(),
    outcomes: parsed.outcomes,
    yesPrice: parsed.yesPrice,
    noPrice: parsed.noPrice,
    liquidity,
    volume24hr,
    active: Boolean(raw.active ?? true),
    closed: Boolean(raw.closed ?? false),
    endDate: raw.endDate ?? null,
  };
}

export interface GammaSearchOptions {
  minLiquidity?: number;
  limit?: number;
}

function scoreMarket(m: GammaMarket): number {
  return m.volume24hr * 0.6 + m.liquidity * 0.4;
}

/**
 * Ranks markets while round-robin diversifying across distinct `eventSlug`s first,
 * so multi-outcome events don't crowd out other active events.
 */
export function diversifyMarketsByEvent(markets: GammaMarket[], limit: number): GammaMarket[] {
  if (markets.length === 0 || limit <= 0) return [];

  const groups = new Map<string, GammaMarket[]>();
  for (const m of markets) {
    const key = m.eventSlug || m.slug;
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(m);
    } else {
      groups.set(key, [m]);
    }
  }

  const sortedBuckets = Array.from(groups.values())
    .map((bucket) => bucket.sort((a, b) => scoreMarket(b) - scoreMarket(a)))
    .sort((a, b) => scoreMarket(b[0]) - scoreMarket(a[0]));

  const diversified: GammaMarket[] = [];
  let depth = 0;
  while (diversified.length < limit) {
    let addedInRound = false;
    for (const bucket of sortedBuckets) {
      if (depth < bucket.length) {
        diversified.push(bucket[depth]);
        addedInRound = true;
        if (diversified.length >= limit) break;
      }
    }
    if (!addedInRound) break;
    depth++;
  }

  return diversified;
}

/**
 * Searches Polymarket Gamma API for active, liquid binary markets matching `topic`.
 */
export async function searchPolymarketMarkets(
  topic: string,
  options: GammaSearchOptions = {},
): Promise<{ markets: GammaMarket[]; usedFallback: boolean }> {
  const minLiquidity = options.minLiquidity ?? 500;
  const limit = options.limit ?? 30;

  const byCondition = new Map<string, GammaMarket>();

  const searchUrl = `${GAMMA_BASE_URL}/public-search?q=${encodeURIComponent(
    topic,
  )}&events_status=active&limit_per_type=50`;

  const searchRes = await fetch(searchUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!searchRes.ok) {
    throw new Error(`Polymarket /public-search failed (${searchRes.status}): ${await searchRes.text()}`);
  }
  const searchJson = (await searchRes.json()) as { events?: RawGammaEvent[] };

  for (const ev of searchJson.events ?? []) {
    const evSlug = ev.slug ?? '';
    for (const raw of ev.markets ?? []) {
      const normalized = normalizeMarket(raw, evSlug);
      if (!normalized) continue;
      if (normalized.liquidity < minLiquidity) continue;
      const key = normalized.conditionId.toLowerCase();
      if (!byCondition.has(key)) {
        byCondition.set(key, normalized);
      }
    }
  }

  let usedFallback = false;

  // If public-search returns fewer than 4 candidates, scan active markets by keyword
  if (byCondition.size < 4) {
    const marketsUrl = `${GAMMA_BASE_URL}/markets?active=true&closed=false&limit=100`;
    const marketsRes = await fetch(marketsUrl, {
      headers: { Accept: 'application/json' },
    });
    if (marketsRes.ok) {
      const list = (await marketsRes.json()) as RawGammaMarket[];
      const tokens = topic
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 2);

      for (const raw of list) {
        const normalized = normalizeMarket(raw);
        if (!normalized || normalized.liquidity < minLiquidity) continue;
        const haystack = `${normalized.question} ${normalized.description} ${normalized.slug}`.toLowerCase();
        const matches = tokens.length > 0 && tokens.some((tok) => haystack.includes(tok));
        if (matches) {
          const key = normalized.conditionId.toLowerCase();
          if (!byCondition.has(key)) byCondition.set(key, normalized);
        }
      }

      if (byCondition.size === 0) {
        usedFallback = true;
        for (const raw of list) {
          const normalized = normalizeMarket(raw);
          if (!normalized || normalized.liquidity < minLiquidity) continue;
          const key = normalized.conditionId.toLowerCase();
          if (!byCondition.has(key)) byCondition.set(key, normalized);
          if (byCondition.size >= limit) break;
        }
      }
    }
  }

  const markets = diversifyMarketsByEvent(Array.from(byCondition.values()), limit);

  return { markets, usedFallback };
}

export interface LiveMarketQuote {
  conditionId: string;
  slug: string;
  yesPrice: number;
  noPrice: number;
  active: boolean;
  closed: boolean;
}

/**
 * Fetches live YES/NO prices for a market by `marketSlug` (preferred) or `conditionId`.
 */
export async function fetchLiveMarketQuote(params: {
  marketSlug?: string;
  conditionId?: string;
}): Promise<LiveMarketQuote | null> {
  const url = params.marketSlug
    ? `${GAMMA_BASE_URL}/markets?slug=${encodeURIComponent(params.marketSlug)}`
    : params.conditionId
      ? `${GAMMA_BASE_URL}/markets?condition_ids=${encodeURIComponent(params.conditionId)}`
      : null;

  if (!url) return null;

  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;

  const list = (await res.json()) as RawGammaMarket[];
  const raw = list[0];
  if (!raw) return null;

  const outcomes = parseJsonStringArray(raw.outcomes).map((v) => String(v));
  const prices = parseJsonStringArray(raw.outcomePrices).map((v) => toFiniteNumber(v));
  const yesIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'yes');
  const noIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'no');
  if (yesIdx === -1 || noIdx === -1 || prices.length < 2) return null;

  return {
    conditionId: raw.conditionId ?? params.conditionId ?? '',
    slug: raw.slug ?? params.marketSlug ?? '',
    yesPrice: prices[yesIdx],
    noPrice: prices[noIdx],
    active: Boolean(raw.active ?? true),
    closed: Boolean(raw.closed ?? false),
  };
}
