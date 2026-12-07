import type { PolymarketTopic, ThesisLegBlueprint, ThesisRecord, ThesisStance } from '@doomorbloom/shared';
import { z } from 'zod';
import { isHumanReadableDevnetMarket, normalizeWeightsTo10000 } from '../agents/scout.js';
import type { WardenService } from '../agents/warden.js';
import { runDraftPipeline } from './draft-pipeline.js';
import { callStructuredJson, getLlmModel } from './llm.js';
import type { DevnetPmAmmMarket } from './pm-amm.js';
import { matchCatalogMarkets, type GammaMarket } from './polymarket.js';
import { fetchSpotPrice, type SpotPriceQuote } from './price-oracle.js';
import {
  appendAgentLog,
  getSeededTheses,
  retireStaleSeededTheses,
  upsertThesis,
} from './supabase.js';

const DEFAULT_SEED_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MIN_SEED_INTERVAL_MS = 15 * 60 * 1000;
const MAX_SEED_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_DAILY_SEED_COUNT = 5;
const MIN_CANDIDATE_RUNWAY_MS = 36 * 60 * 60 * 1000;
const MIN_LEG_RUNWAY_MS = 18 * 60 * 60 * 1000;

const SeedIdeaSchema = z.object({
  topic: z.string().min(2).max(60),
  stance: z.enum(['doom', 'bloom']),
  rawText: z.string().min(16).max(280),
});

const SeedIdeasResponseSchema = z.object({
  theses: z.array(SeedIdeaSchema).min(2).max(8),
});

export interface ThesisSeedCandidate {
  topic: string;
  stance: ThesisStance;
  rawText: string;
}

export interface SeedDailyThesesResult {
  dateUtc: string;
  skipped: boolean;
  reason?: string;
  retiredCount: number;
  existingTodayCount: number;
  createdCount: number;
  created: Array<{
    id: string;
    onchainThesisId: string;
    topic: string;
    stance: ThesisStance;
    rawText: string;
    legCount: number;
  }>;
  errors: string[];
}

export function isThesisSeedingEnabled(): boolean {
  const raw = process.env.THESIS_SEED_ENABLED?.trim().toLowerCase();
  if (!raw) return true;
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

export function getThesisSeedIntervalMs(): number {
  const raw = process.env.THESIS_SEED_INTERVAL_MS?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (
      Number.isFinite(parsed) &&
      parsed >= MIN_SEED_INTERVAL_MS &&
      parsed <= MAX_SEED_INTERVAL_MS
    ) {
      return parsed;
    }
  }
  return DEFAULT_SEED_INTERVAL_MS;
}

export function getDailyThesisSeedCount(): number {
  const raw = process.env.DAILY_THESIS_SEED_COUNT?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.min(8, Math.max(1, Math.round(parsed)));
    }
  }
  return DEFAULT_DAILY_SEED_COUNT;
}

function slugifySeedKey(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return slug || 'market';
}

function hasSufficientRunway(expiryIso: string | null | undefined, minRunwayMs: number): boolean {
  if (!expiryIso) return true;
  const ms = Date.parse(expiryIso);
  if (!Number.isFinite(ms)) return true;
  return ms - Date.now() >= minRunwayMs;
}

export function hasHealthyBlueprintRunway(
  legs: ThesisLegBlueprint[],
  minRunwayMs = MIN_LEG_RUNWAY_MS,
): boolean {
  if (legs.length === 0) return false;
  return legs.every((leg) => hasSufficientRunway(leg.expiryTs, minRunwayMs));
}

function retainHealthyLegs(
  legs: ThesisLegBlueprint[],
  minRunwayMs = MIN_LEG_RUNWAY_MS,
): ThesisLegBlueprint[] {
  const healthy = legs.filter((leg) => hasSufficientRunway(leg.expiryTs, minRunwayMs));
  if (healthy.length === 0 || healthy.length === legs.length) return healthy;
  const weights = normalizeWeightsTo10000(healthy.map((l) => l.weightBps));
  return healthy.map((leg, idx) => ({ ...leg, weightBps: weights[idx] }));
}

function classifyDevnetThemeBucket(question: string): string {
  const q = question.toLowerCase();
  if (/\b(btc|bitcoin)\b/.test(q)) return 'bitcoin';
  if (/\b(eth|ethereum)\b/.test(q)) return 'ethereum';
  if (/\b(sol|solana)\b/.test(q)) return 'solana';
  if (/\bgold\b/.test(q)) return 'gold';
  if (/\b(fed|fomc|bps|rate|cpi|inflation)\b/.test(q)) return 'macro';
  if (/\b(openai|nvidia|avgo|cloudflare|vercel|github|discord|ai)\b/.test(q)) return 'tech';
  return 'other';
}

function selectDiverseDevnetHighlights(
  markets: DevnetPmAmmMarket[],
  warden: WardenService,
): Array<{
  question: string;
  yesCents: number;
  liquidityUsd: number;
  expiryIso: string;
  bucket: string;
}> {
  const filtered = markets.filter(
    (m) =>
      m.secondsLeft >= 36 * 3600 &&
      isHumanReadableDevnetMarket(m.question) &&
      !/^(GW\d+:|HW\s|Raincheck\s)/i.test(m.question) &&
      warden.evaluateAuthority(m.creatorAuthority).allowed,
  );

  const bucketCounts = new Map<string, number>();
  const out: Array<{
    question: string;
    yesCents: number;
    liquidityUsd: number;
    expiryIso: string;
    bucket: string;
  }> = [];

  for (const m of filtered) {
    const bucket = classifyDevnetThemeBucket(m.question);
    const count = bucketCounts.get(bucket) ?? 0;
    if (count >= 3) continue;
    bucketCounts.set(bucket, count + 1);
    out.push({
      question: m.question,
      yesCents: Math.round(m.yesPrice * 100),
      liquidityUsd: Math.round(m.lEff),
      expiryIso: m.expiryIso,
      bucket,
    });
    if (out.length >= 18) break;
  }

  return out;
}

function topicMatchesDevnetPool(
  topic: PolymarketTopic,
  devnetHighlights: Array<{ question: string; bucket: string }>,
): boolean {
  const hay = `${topic.topic} ${topic.summary} ${topic.sampleMarkets.join(' ')}`.toLowerCase();
  const topicWords = topic.topic
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  for (const d of devnetHighlights) {
    const q = d.question.toLowerCase();
    if (topicWords.some((w) => q.includes(w))) return true;
  }

  if (/\b(bitcoin|btc)\b/.test(hay) && devnetHighlights.some((d) => d.bucket === 'bitcoin')) return true;
  if (/\b(ethereum|eth)\b/.test(hay) && devnetHighlights.some((d) => d.bucket === 'ethereum')) return true;
  if (/\b(solana|sol|defi|crypto)\b/.test(hay) && devnetHighlights.some((d) => d.bucket === 'solana')) return true;
  if (/\b(gold|tariff|inflation|cpi|fed|fomc|rates|macro|economy)\b/.test(hay) && devnetHighlights.some((d) => d.bucket === 'macro' || d.bucket === 'gold')) return true;
  if (/\b(openai|ai|nvidia|tech|cloud)\b/.test(hay) && devnetHighlights.some((d) => d.bucket === 'tech')) return true;
  return false;
}
function formatSpotSummary(quotes: SpotPriceQuote[]): string {
  return quotes
    .map((q) => {
      const decimals = q.price >= 100 ? 0 : 2;
      return `${q.symbol}: $${q.price.toLocaleString('en-US', {
        maximumFractionDigits: decimals,
      })}`;
    })
    .join(' · ');
}

function selectTopicClustersForSeeding(
  topics: PolymarketTopic[],
  catalogMarkets: GammaMarket[],
): Array<{
  topic: PolymarketTopic;
  sampleMarkets: Array<{
    question: string;
    yesCents: number;
    volume24hrUsd: number;
    endDate: string | null;
  }>;
}> {
  const nonSports = topics.filter((t) => t.category !== 'Sports');
  const pool = nonSports.length >= 6 ? nonSports : topics;

  // Diversify across categories first, then fill by topic score
  const picked: PolymarketTopic[] = [];
  const seenTopicKeys = new Set<string>();
  const seenCategories = new Set<string>();

  for (const t of pool) {
    const key = t.topic.toLowerCase();
    if (seenTopicKeys.has(key) || seenCategories.has(t.category)) continue;
    seenCategories.add(t.category);
    seenTopicKeys.add(key);
    picked.push(t);
    if (picked.length >= 16) break;
  }

  for (const t of pool) {
    if (picked.length >= 16) break;
    const key = t.topic.toLowerCase();
    if (seenTopicKeys.has(key)) continue;
    seenTopicKeys.add(key);
    picked.push(t);
  }

  const freshCatalog = catalogMarkets.filter(
    (m) =>
      m.active &&
      !m.closed &&
      m.yesPrice >= 0.04 &&
      m.yesPrice <= 0.96 &&
      hasSufficientRunway(m.endDate, MIN_CANDIDATE_RUNWAY_MS),
  );

  return picked
    .map((t) => {
      const matched = matchCatalogMarkets(
        freshCatalog,
        [t.topic, ...t.sampleMarkets.slice(0, 2)],
        { minLiquidity: 500, limit: 3 },
      );
      return {
        topic: t,
        sampleMarkets: matched.map((m) => ({
          question: m.question,
          yesCents: Math.round(m.yesPrice * 100),
          volume24hrUsd: Math.round(m.volume24hr),
          endDate: m.endDate,
        })),
      };
    })
    .filter((entry) => entry.sampleMarkets.length > 0 || entry.topic.marketCount > 0);
}

function buildDeterministicFallbackIdeas(params: {
  clusters: ReturnType<typeof selectTopicClustersForSeeding>;
  spotQuotes: SpotPriceQuote[];
  avoidPairs: Set<string>;
  targetCount: number;
}): ThesisSeedCandidate[] {
  const spotMap = new Map(params.spotQuotes.map((q) => [q.symbol.toUpperCase(), q]));
  const ideas: ThesisSeedCandidate[] = [];

  for (let i = 0; i < params.clusters.length && ideas.length < params.targetCount; i++) {
    const { topic, sampleMarkets } = params.clusters[i];
    const preferred: ThesisStance = i % 2 === 0 ? 'bloom' : 'doom';
    const alternate: ThesisStance = preferred === 'bloom' ? 'doom' : 'bloom';
    const stance = !params.avoidPairs.has(`${topic.topic.trim().toLowerCase()}:${preferred}`)
      ? preferred
      : !params.avoidPairs.has(`${topic.topic.trim().toLowerCase()}:${alternate}`)
        ? alternate
        : null;
    if (!stance) continue;
    const topMarket = sampleMarkets[0];
    const btc = spotMap.get('BTC');
    const sol = spotMap.get('SOL');
    const spotHint =
      topic.category === 'Crypto' && btc
        ? ` (BTC at $${Math.round(btc.price).toLocaleString('en-US')}${
            sol ? `, SOL at $${sol.price.toFixed(0)}` : ''
          })`
        : '';

    const rawText = topMarket
      ? stance === 'bloom'
        ? `${topic.topic} tailwinds look underpriced${spotHint} — "${topMarket.question}" at ${topMarket.yesCents}¢ leaves room for upside repricing.`
        : `${topic.topic} consensus looks fragile${spotHint} — "${topMarket.question}" at ${topMarket.yesCents}¢ understates near-term downside risk.`
      : stance === 'bloom'
        ? `Market momentum in ${topic.topic} is building${spotHint}; betting ${topic.topic} expectations surprise to the upside.`
        : `Risk-off pressures around ${topic.topic} are building${spotHint}; fading consensus optimism across linked markets.`;

    ideas.push({
      topic: topic.topic,
      stance,
      rawText: rawText.slice(0, 260),
    });
  }

  return ideas;
}

async function generateMarketDrivenIdeas(params: {
  dateUtc: string;
  topics: PolymarketTopic[];
  catalogMarkets: GammaMarket[];
  spotQuotes: SpotPriceQuote[];
  devnetHighlights: Array<{
    question: string;
    yesCents: number;
    liquidityUsd: number;
    expiryIso: string;
    bucket: string;
  }>;
  allowCustomMarkets: boolean;
  avoidPairs: Set<string>;
  targetCount: number;
}): Promise<ThesisSeedCandidate[]> {
  const allClusters = selectTopicClustersForSeeding(params.topics, params.catalogMarkets);
  if (allClusters.length === 0 && params.devnetHighlights.length === 0) return [];

  const devnetMatchedClusters =
    !params.allowCustomMarkets && params.devnetHighlights.length > 0
      ? allClusters.filter((c) => topicMatchesDevnetPool(c.topic, params.devnetHighlights))
      : allClusters;

  const clusters =
    devnetMatchedClusters.length >= Math.min(3, params.targetCount)
      ? devnetMatchedClusters
      : allClusters;

  const desiredTotal = Math.min(8, Math.max(params.targetCount + 2, 4));
  const fallbackIdeas = buildDeterministicFallbackIdeas({
    clusters,
    spotQuotes: params.spotQuotes,
    avoidPairs: params.avoidPairs,
    targetCount: desiredTotal,
  });

  if (!process.env.LLM_API_KEY?.trim()) {
    return fallbackIdeas;
  }

  const devnetRule = params.allowCustomMarkets
    ? '3. Choose "topic" verbatim from the provided topic list (or a major live Devnet pool theme like "Bitcoin", "Ethereum", "Solana", "Gold", "Fed Rates") so downstream market search and Stan pools match cleanly, and diversify across categories.'
    : '3. IMPORTANT: Choose topics that map DIRECTLY to the provided "liveDevnetPools" or closely correlated macro/crypto/tech drivers (e.g. "Bitcoin", "Ethereum", "Solana", "Gold", "Fed Rates", "Inflation", "OpenAI", "AI") so every basket leg on Devnet is directly relevant—avoid regional politics/elections that have no matching Devnet pools.';

  try {
    const llmRes = await callStructuredJson({
      model: getLlmModel(),
      reasoningEffort: 'low',
      maxTokens: 2_500,
      timeoutMs: 45_000,
      systemPrompt: `You are Bloomer (scout), the market-desk analyst for Doblo, generating daily tweet-style prediction-market theses grounded in TODAY's live market odds and spot prices.
Given active market themes, live Polymarket/Kalshi questions with YES odds (in cents), live Devnet pools, and current spot prices:
1. Write ${desiredTotal} crisp, opinionated tweet-length conviction takes ("rawText", 1–2 punchy sentences, max 240 chars) reacting to what prediction markets are pricing right now.
2. Reference concrete current market odds or spot levels naturally when helpful (e.g. "With X priced at 38¢..." or "BTC holding $... while..."). Never invent external news facts not supported by the supplied market data.
${devnetRule}
4. Balance "stance" between "bloom" (bullish / upside / risk-on / surprise beat) and "doom" (bearish / downside / risk-off / disappointment) so traders have clear takes to APE or FADE.
5. Avoid repeating any topic+stance pair listed in "alreadySeededToday".
Return JSON: { "theses": [ { "topic": string, "stance": "doom" | "bloom", "rawText": string } ] }.`,
      userPrompt: JSON.stringify({
        dateUtc: params.dateUtc,
        spotPrices: formatSpotSummary(params.spotQuotes),
        alreadySeededToday: Array.from(params.avoidPairs),
        liveDevnetPools: params.devnetHighlights.map((d) => ({
          question: d.question,
          yesCents: d.yesCents,
          liquidityUsd: d.liquidityUsd,
          expiryIso: d.expiryIso,
        })),
        marketThemes: clusters.slice(0, 14).map((c) => ({
          topic: c.topic.topic,
          category: c.topic.category,
          summary: c.topic.summary,
          volume24hrUsd: c.topic.volume24hr,
          markets: c.sampleMarkets,
        })),
      }),
      schema: SeedIdeasResponseSchema,
    });

    const canonicalTopicByLower = new Map(
      params.topics.map((t) => [t.topic.trim().toLowerCase(), t.topic]),
    );
    const deduped: ThesisSeedCandidate[] = [];
    const seenPairs = new Set<string>();

    for (const item of llmRes.theses) {
      const cleanTopic =
        canonicalTopicByLower.get(item.topic.trim().toLowerCase()) ?? item.topic.trim();
      const pairKey = `${cleanTopic.toLowerCase()}:${item.stance}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      deduped.push({
        topic: cleanTopic,
        stance: item.stance,
        rawText: item.rawText.replace(/\s+/g, ' ').trim().slice(0, 260),
      });
    }

    return deduped.length > 0 ? deduped : fallbackIdeas;
  } catch (err) {
    console.warn('[thesis-seeder] LLM seed generation failed, using market fallback:', err);
    return fallbackIdeas;
  }
}

/**
 * Retires stale un-traded seeded theses and ensures today's feed has fresh, market-driven
 * `tweet` theses backed by live Polymarket/Kalshi/Pyth legs.
 */
export async function seedDailyMarketTheses(params: {
  warden: WardenService;
  count?: number;
  force?: boolean;
}): Promise<SeedDailyThesesResult> {
  const dateUtc = new Date().toISOString().slice(0, 10);
  const todayPrefix = `seed:${dateUtc}:`;
  const targetCount = Math.min(8, Math.max(1, params.count ?? getDailyThesisSeedCount()));

  const retired = await retireStaleSeededTheses({ todayPrefix }).catch((err) => {
    console.warn('[thesis-seeder] Failed retiring stale seeded theses:', err);
    return { retiredCount: 0, retiredIds: [] as string[] };
  });

  const existingSeeds = await getSeededTheses(120).catch(() => [] as ThesisRecord[]);
  const todayPublic = existingSeeds.filter(
    (t) => t.onchain_thesis_id.startsWith(todayPrefix) && t.is_public !== false,
  );

  if (!params.force && todayPublic.length >= targetCount) {
    return {
      dateUtc,
      skipped: true,
      reason: 'already_seeded_today',
      retiredCount: retired.retiredCount,
      existingTodayCount: todayPublic.length,
      createdCount: 0,
      created: [],
      errors: [],
    };
  }

  const feed = await params.warden.topicCatalog.getTopics(false);
  const catalogMarkets = await params.warden.topicCatalog.ensureMarketsLoaded();
  if (feed.source === 'fallback' && catalogMarkets.length === 0) {
    return {
      dateUtc,
      skipped: true,
      reason: 'market_catalog_unavailable',
      retiredCount: retired.retiredCount,
      existingTodayCount: todayPublic.length,
      createdCount: 0,
      created: [],
      errors: [],
    };
  }

  const [devnetMarkets, wardenBal, spotQuotes] = await Promise.all([
    params.warden.getActiveDevnetMarkets().catch(() => []),
    params.warden.getWardenBalances().catch(() => ({ sol: 0, usdc: 0, usdcRaw: 0n })),
    Promise.all(
      ['BTC', 'ETH', 'SOL', 'GOLD'].map((sym) => fetchSpotPrice(sym).catch(() => null)),
    ).then((list) => list.filter((q): q is SpotPriceQuote => Boolean(q))),
  ]);

  const allowCustomMarkets = wardenBal.usdc >= 10;
  const devnetHighlights = selectDiverseDevnetHighlights(devnetMarkets, params.warden);

  const existingIds = new Set(existingSeeds.map((t) => t.onchain_thesis_id));
  const existingTodayPairs = new Set(
    todayPublic.map((t) => `${t.topic.trim().toLowerCase()}:${t.stance}`),
  );

  const neededCount = params.force
    ? targetCount
    : Math.max(0, targetCount - todayPublic.length);

  const ideas = await generateMarketDrivenIdeas({
    dateUtc,
    topics: feed.topics,
    catalogMarkets,
    spotQuotes,
    devnetHighlights,
    allowCustomMarkets,
    avoidPairs: existingTodayPairs,
    targetCount: neededCount,
  });

  const wardenPubkey = params.warden.getWardenPubkey();
  const created: SeedDailyThesesResult['created'] = [];
  const errors: string[] = [];

  for (const idea of ideas) {
    if (created.length >= neededCount) break;

    const pairKey = `${idea.topic.trim().toLowerCase()}:${idea.stance}`;
    let onchainThesisId = `${todayPrefix}${slugifySeedKey(idea.topic)}-${idea.stance}`;
    if (existingIds.has(onchainThesisId)) {
      if (!params.force) continue;
      const suffix = Math.floor((Date.now() / 1000) % 86_400);
      onchainThesisId = `${todayPrefix}${slugifySeedKey(idea.topic)}-${idea.stance}-${suffix}`;
      if (existingTodayPairs.has(pairKey)) continue;
    }

    try {
      const drafted = await runDraftPipeline({
        warden: params.warden,
        entryMode: 'tweet',
        rawText: idea.rawText,
        topic: idea.topic,
        stance: idea.stance,
        userAddress: wardenPubkey,
        isPublic: true,
        persistOpenThesis: false,
      });

      const healthyLegs = retainHealthyLegs(drafted.legs);
      if (healthyLegs.length === 0) {
        errors.push(
          `Skipped "${idea.topic}" (${idea.stance}): all matched legs expire within ${Math.round(
            MIN_LEG_RUNWAY_MS / 3600_000,
          )}h.`,
        );
        continue;
      }

      const persisted = await upsertThesis({
        onchain_thesis_id: onchainThesisId,
        user_address: wardenPubkey,
        topic: drafted.topic,
        stance: drafted.stance,
        entry_mode: 'tweet',
        raw_text: idea.rawText,
        is_public: true,
        trade_action: 'ORIGINAL',
        counter_take: drafted.counterTake,
        legs_blueprint: healthyLegs,
        status: 'open',
      });

      existingIds.add(onchainThesisId);
      existingTodayPairs.add(pairKey);

      await appendAgentLog({
        thesisId: persisted.id,
        agentRole: 'scout',
        eventType: 'thesis_seed',
        message: `Bloomer seeded daily ${persisted.stance.toUpperCase()} thesis on "${persisted.topic}" with ${healthyLegs.length} market legs.`,
        metadata: {
          dateUtc,
          onchainThesisId,
          topic: persisted.topic,
          stance: persisted.stance,
          rawText: idea.rawText,
          legCount: healthyLegs.length,
        },
      });

      created.push({
        id: persisted.id,
        onchainThesisId,
        topic: persisted.topic,
        stance: persisted.stance,
        rawText: idea.rawText,
        legCount: healthyLegs.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${idea.topic} (${idea.stance}): ${msg}`);
    }
  }

  return {
    dateUtc,
    skipped: false,
    retiredCount: retired.retiredCount,
    existingTodayCount: todayPublic.length,
    createdCount: created.length,
    created,
    errors,
  };
}
