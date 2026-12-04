import {
  POLYMARKET_GAMMA_BASE_URL,
  normalizeGammaMarket,
  parseJsonStringArray,
  parseOutcomePrices,
  toFiniteNumber,
  type NormalizedGammaMarket,
  type ParsedOutcomePrices,
  type RawGammaEventMarket,
  type RawGammaTag,
} from '@doomorbloom/shared';

export { parseOutcomePrices, type ParsedOutcomePrices };

export type MarketRetrievalSource = 'direct' | 'expanded' | 'catalog';

export interface GammaMarket extends NormalizedGammaMarket {
  retrievalSource?: MarketRetrievalSource;
}

interface RawGammaEvent {
  slug?: string;
  title?: string;
  tags?: RawGammaTag[];
  markets?: RawGammaEventMarket[];
}

export interface GammaSearchOptions {
  minLiquidity?: number;
  limit?: number;
  catalogMarkets?: GammaMarket[];
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'will',
  'are',
  'not',
  'from',
  'that',
  'this',
  'into',
  'over',
  'under',
  'about',
  'against',
  'more',
  'less',
  'than',
]);

const SHORT_DOMAIN_TOKENS = new Set(['ai', 'us', 'uk', 'eu', 'f1', 'ev', 'fx']);

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tokenizeQueryTerms(queries: string[]): string[] {
  const tokens = new Set<string>();
  for (const q of queries) {
    const parts = q
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(
        (tok) =>
          (tok.length >= 3 || SHORT_DOMAIN_TOKENS.has(tok)) && !STOP_WORDS.has(tok),
      );
    for (const part of parts) {
      tokens.add(part);
    }
  }
  return Array.from(tokens);
}

export function scoreMarket(m: GammaMarket): number {
  return m.volume24hr * 0.6 + m.liquidity * 0.4;
}

function sourceRankWeight(m: GammaMarket): number {
  if (m.retrievalSource === 'direct') return 2;
  if (m.retrievalSource === 'expanded') return 1;
  return 0;
}

/**
 * Ranks markets while round-robin diversifying across distinct `eventSlug`s first,
 * so multi-outcome events don't crowd out other active events.
 */
function buildQueryMatchers(queries: string[]): {
  phraseMatchers: RegExp[];
  tokenMatchers: RegExp[];
} {
  const tokens = tokenizeQueryTerms(queries);
  const phrases = queries.map((q) => q.trim().toLowerCase()).filter((q) => q.length >= 2);
  return {
    phraseMatchers: phrases.map((p) => new RegExp(`\\b${escapeRegExp(p)}\\b`, 'i')),
    tokenMatchers: tokens.map((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i')),
  };
}

export function diversifyMarketsByEvent(
  markets: GammaMarket[],
  limit: number,
  queries: string[] = [],
): GammaMarket[] {
  if (markets.length === 0 || limit <= 0) return [];

  const { phraseMatchers, tokenMatchers } = buildQueryMatchers(queries);

  const queryMatchScore = (m: GammaMarket): number => {
    if (phraseMatchers.length === 0 && tokenMatchers.length === 0) return 0;
    let score = 0;
    for (const rx of phraseMatchers) {
      if (rx.test(m.question)) score += 6;
    }
    for (const rx of tokenMatchers) {
      if (rx.test(m.question)) score += 2;
    }
    return score;
  };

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
    .map((bucket) =>
      bucket.sort(
        (a, b) =>
          queryMatchScore(b) - queryMatchScore(a) ||
          sourceRankWeight(b) - sourceRankWeight(a) ||
          scoreMarket(b) - scoreMarket(a),
      ),
    )
    .sort(
      (a, b) =>
        queryMatchScore(b[0]) - queryMatchScore(a[0]) ||
        sourceRankWeight(b[0]) - sourceRankWeight(a[0]) ||
        scoreMarket(b[0]) - scoreMarket(a[0]),
    );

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
 * Ranks cached catalog markets by whole-word / phrase overlap against expanded search terms,
 * weighted with market volume and liquidity.
 */
export function matchCatalogMarkets(
  catalog: GammaMarket[],
  queries: string[],
  options: { minLiquidity?: number; limit?: number } = {},
): GammaMarket[] {
  if (catalog.length === 0 || queries.length === 0) return [];
  const minLiquidity = options.minLiquidity ?? 500;
  const limit = options.limit ?? 60;
  const { phraseMatchers, tokenMatchers } = buildQueryMatchers(queries);
  if (phraseMatchers.length === 0 && tokenMatchers.length === 0) return [];

  const scored: Array<{ market: GammaMarket; matchScore: number }> = [];
  for (const m of catalog) {
    if (m.liquidity < minLiquidity) continue;
    const primaryHaystack = `${m.question} ${m.eventTitle} ${m.tags.join(' ')}`;
    const fullHaystack = `${primaryHaystack} ${m.description} ${m.slug}`;

    let hits = 0;
    for (const rx of phraseMatchers) {
      if (rx.test(primaryHaystack)) hits += 5;
      else if (rx.test(fullHaystack)) hits += 2;
    }
    for (const rx of tokenMatchers) {
      if (rx.test(primaryHaystack)) hits += 2;
      else if (rx.test(fullHaystack)) hits += 1;
    }
    if (hits === 0) continue;

    const activityBoost =
      Math.log10(Math.max(1, m.volume24hr) + 1) * 1.4 +
      Math.log10(Math.max(1, m.liquidity) + 1) * 0.8;
    scored.push({
      market: { ...m, retrievalSource: m.retrievalSource ?? 'catalog' },
      matchScore: hits * 5 + activityBoost,
    });
  }

  scored.sort((a, b) => b.matchScore - a.matchScore);
  return diversifyMarketsByEvent(
    scored.slice(0, limit * 3).map((s) => s.market),
    limit,
  );
}

async function fetchPublicSearchQuery(
  query: string,
  minLiquidity: number,
  source: MarketRetrievalSource,
): Promise<GammaMarket[]> {
  const searchUrl = `${POLYMARKET_GAMMA_BASE_URL}/public-search?q=${encodeURIComponent(
    query,
  )}&events_status=active&limit_per_type=50`;

  const searchRes = await fetch(searchUrl, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!searchRes.ok) {
    throw new Error(`Polymarket /public-search failed (${searchRes.status}): ${await searchRes.text()}`);
  }
  const searchJson = (await searchRes.json()) as { events?: RawGammaEvent[] };

  const out: GammaMarket[] = [];
  for (const ev of searchJson.events ?? []) {
    const evSlug = ev.slug ?? '';
    const evTitle = ev.title ?? '';
    const tags = (ev.tags ?? [])
      .map((t) => String(t.label ?? t.slug ?? '').trim())
      .filter(Boolean);
    for (const raw of ev.markets ?? []) {
      const normalized = normalizeGammaMarket(raw, {
        eventSlug: evSlug,
        eventTitle: evTitle,
        tags,
        minLiquidity,
      });
      if (!normalized) continue;
      out.push({ ...normalized, retrievalSource: source });
    }
  }
  return out;
}

const SOURCE_PRIORITY: Record<MarketRetrievalSource, number> = {
  direct: 3,
  expanded: 2,
  catalog: 1,
};

function mergeMarketCandidate(
  byCondition: Map<string, GammaMarket>,
  market: GammaMarket,
): void {
  const key = market.conditionId.toLowerCase();
  const existing = byCondition.get(key);
  if (!existing) {
    byCondition.set(key, market);
    return;
  }
  const nextSource = market.retrievalSource ?? 'catalog';
  const prevSource = existing.retrievalSource ?? 'catalog';
  if (SOURCE_PRIORITY[nextSource] > SOURCE_PRIORITY[prevSource]) {
    byCondition.set(key, {
      ...existing,
      ...market,
      eventTitle: market.eventTitle || existing.eventTitle,
      tags: market.tags.length > 0 ? market.tags : existing.tags,
      retrievalSource: nextSource,
    });
  }
}

/**
 * Searches Polymarket across multiple expanded queries plus an optional deep cached catalog
 * so indirect/macro/cross-market plays can be surfaced alongside direct keyword hits.
 */
export async function searchPolymarketMarketsBatch(
  queries: string[],
  options: GammaSearchOptions = {},
): Promise<{
  markets: GammaMarket[];
  directCount: number;
  expandedCount: number;
  catalogMatchedCount: number;
  usedFallback: boolean;
}> {
  const minLiquidity = options.minLiquidity ?? 500;
  const limit = options.limit ?? 80;

  const cleanQueries: string[] = [];
  const seenQ = new Set<string>();
  for (const raw of queries) {
    const trimmed = raw.trim();
    if (trimmed.length < 2) continue;
    const key = trimmed.toLowerCase();
    if (seenQ.has(key)) continue;
    seenQ.add(key);
    cleanQueries.push(trimmed);
    if (cleanQueries.length >= 8) break;
  }

  if (cleanQueries.length === 0) {
    return { markets: [], directCount: 0, expandedCount: 0, catalogMatchedCount: 0, usedFallback: false };
  }

  const byCondition = new Map<string, GammaMarket>();
  const searchSettled = await Promise.allSettled(
    cleanQueries.map((q, idx) =>
      fetchPublicSearchQuery(q, minLiquidity, idx === 0 ? 'direct' : 'expanded'),
    ),
  );

  let succeededRequests = 0;
  let lastError: unknown = null;
  for (const res of searchSettled) {
    if (res.status === 'fulfilled') {
      succeededRequests++;
      for (const m of res.value) {
        mergeMarketCandidate(byCondition, m);
      }
    } else {
      lastError = res.reason;
    }
  }

  const directCount = Array.from(byCondition.values()).filter(
    (m) => m.retrievalSource === 'direct',
  ).length;
  const expandedCount = Array.from(byCondition.values()).filter(
    (m) => m.retrievalSource === 'expanded',
  ).length;

  let catalogMatchedCount = 0;
  const catalog = options.catalogMarkets ?? [];
  if (catalog.length > 0) {
    const catalogMatches = matchCatalogMarkets(catalog, cleanQueries, {
      minLiquidity,
      limit: Math.max(40, Math.floor(limit / 2)),
    });
    for (const m of catalogMatches) {
      const before = byCondition.size;
      mergeMarketCandidate(byCondition, { ...m, retrievalSource: 'catalog' });
      if (byCondition.size > before) catalogMatchedCount++;
    }
  }

  let usedFallback = false;

  // If live search + catalog matching still found very few markets, scan active markets directly
  if (byCondition.size < 4) {
    const marketsUrl = `${POLYMARKET_GAMMA_BASE_URL}/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=100`;
    const marketsRes = await fetch(marketsUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);

    if (marketsRes && marketsRes.ok) {
    const list = (await marketsRes.json()) as RawGammaEventMarket[];
      const { tokenMatchers } = buildQueryMatchers(cleanQueries);

      for (const raw of list) {
        const normalized = normalizeGammaMarket(raw, { minLiquidity });
        if (!normalized) continue;
        const haystack = `${normalized.question} ${normalized.description} ${normalized.slug}`;
        const matches = tokenMatchers.length > 0 && tokenMatchers.some((rx) => rx.test(haystack));
        if (matches) {
          mergeMarketCandidate(byCondition, { ...normalized, retrievalSource: 'direct' });
        }
      }

      if (byCondition.size === 0) {
        usedFallback = true;
        for (const raw of list) {
          const normalized = normalizeGammaMarket(raw, { minLiquidity });
          if (!normalized) continue;
          mergeMarketCandidate(byCondition, { ...normalized, retrievalSource: 'catalog' });
          if (byCondition.size >= limit) break;
        }
      }
    } else if (succeededRequests === 0 && byCondition.size === 0 && lastError) {
      throw lastError;
    }
  }

  // Preserve query-matched hits (direct > expanded > catalog-matched) first so broad catalog fillers
  // never evict relevant topic/expanded markets; fill remaining slots with top broad catalog plays.
  const matchedMarkets = diversifyMarketsByEvent(
    Array.from(byCondition.values()),
    limit,
    cleanQueries,
  );

  if (catalog.length > 0) {
    const matchedBudget =
      matchedMarkets.length > Math.max(20, limit - 30)
        ? Math.max(20, limit - 30)
        : matchedMarkets.length;
    const prioritizedMatched = matchedMarkets.slice(0, matchedBudget);
    const seenIds = new Set(prioritizedMatched.map((m) => m.conditionId.toLowerCase()));

    const remainingSlots = Math.max(0, limit - prioritizedMatched.length);
    const broadTop =
      remainingSlots > 0
        ? diversifyMarketsByEvent(
            catalog.filter(
              (m) => m.liquidity >= minLiquidity && !seenIds.has(m.conditionId.toLowerCase()),
            ),
            remainingSlots,
          ).map((m) => ({ ...m, retrievalSource: 'catalog' as const }))
        : [];

    return {
      markets: [...prioritizedMatched, ...broadTop],
      directCount,
      expandedCount,
      catalogMatchedCount,
      usedFallback,
    };
  }

  return {
    markets: matchedMarkets,
    directCount,
    expandedCount,
    catalogMatchedCount,
    usedFallback,
  };
}

/**
 * Searches Polymarket Gamma API for active, liquid binary markets matching `topic`.
 */
export async function searchPolymarketMarkets(
  topic: string,
  options: GammaSearchOptions = {},
): Promise<{ markets: GammaMarket[]; usedFallback: boolean }> {
  const { markets, usedFallback } = await searchPolymarketMarketsBatch([topic], {
    minLiquidity: options.minLiquidity ?? 500,
    limit: options.limit ?? 30,
    catalogMarkets: options.catalogMarkets,
  });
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
    ? `${POLYMARKET_GAMMA_BASE_URL}/markets?slug=${encodeURIComponent(params.marketSlug)}`
    : params.conditionId
      ? `${POLYMARKET_GAMMA_BASE_URL}/markets?condition_ids=${encodeURIComponent(params.conditionId)}`
      : null;

  if (!url) return null;

  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;

  const list = (await res.json()) as RawGammaEventMarket[];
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
