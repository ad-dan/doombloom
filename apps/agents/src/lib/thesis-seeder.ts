import type { PolymarketTopic, ThesisLegBlueprint, ThesisRecord, ThesisStance } from '@doomorbloom/shared';
import { z } from 'zod';
import { normalizeWeightsTo10000 } from '../agents/scout.js';
import type { WardenService } from '../agents/warden.js';
import { runDraftPipeline } from './draft-pipeline.js';
import { callStructuredJson, getLlmModel } from './llm.js';
import { matchCatalogMarkets, type GammaMarket } from './polymarket.js';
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

const CRYPTO_TOPIC_PATTERN =
  /\b(crypto|bitcoin|btc|ethereum|eth|solana|sol|xrp|ripple|doge|dogecoin|memecoin|defi|altcoin|sui|avax|chainlink|stablecoin|token|airdrop|fdv|etf)\b/i;

const SeedIdeaSchema = z.object({
  topic: z.string().min(2).max(60),
  headline: z.string().min(8).max(120),
  thesis: z.string().min(20).max(320),
  stance: z.enum(['doom', 'bloom']),
});

const SeedIdeasResponseSchema = z.object({
  theses: z.array(SeedIdeaSchema).min(2).max(8),
});

export interface ThesisSeedCandidate {
  topic: string;
  headline: string;
  thesis: string;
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

function isCryptoTopic(t: PolymarketTopic): boolean {
  if (t.category === 'Crypto') return true;
  return CRYPTO_TOPIC_PATTERN.test(`${t.topic} ${t.summary}`);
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
  const nonCryptoNonSports = topics.filter(
    (t) => t.category !== 'Sports' && !isCryptoTopic(t),
  );
  const nonCryptoFallback = topics.filter((t) => !isCryptoTopic(t));
  const pool =
    nonCryptoNonSports.length >= 6
      ? nonCryptoNonSports
      : nonCryptoFallback.length >= 6
        ? nonCryptoFallback
        : topics;

  // Diversify across Macro, Culture, Tech & AI, Politics, Geopolitics, Business first
  const preferredCategoryOrder = [
    'Macro',
    'Culture',
    'Tech & AI',
    'Politics',
    'Geopolitics',
    'Business',
    'Markets',
  ];
  const orderedPool = [...pool].sort((a, b) => {
    const idxA = preferredCategoryOrder.indexOf(a.category);
    const idxB = preferredCategoryOrder.indexOf(b.category);
    const rankA = idxA === -1 ? 99 : idxA;
    const rankB = idxB === -1 ? 99 : idxB;
    if (rankA !== rankB) return rankA - rankB;
    return b.score - a.score;
  });

  const picked: PolymarketTopic[] = [];
  const seenTopicKeys = new Set<string>();
  const seenCategories = new Set<string>();

  for (const t of orderedPool) {
    const key = t.topic.toLowerCase();
    if (seenTopicKeys.has(key) || seenCategories.has(t.category)) continue;
    seenCategories.add(t.category);
    seenTopicKeys.add(key);
    picked.push(t);
    if (picked.length >= 18) break;
  }

  for (const t of pool) {
    if (picked.length >= 18) break;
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
  avoidPairs: Set<string>;
  targetCount: number;
}): ThesisSeedCandidate[] {
  const ideas: ThesisSeedCandidate[] = [];

  for (let i = 0; i < params.clusters.length && ideas.length < params.targetCount; i++) {
    const { topic } = params.clusters[i];
    const preferred: ThesisStance = i % 2 === 0 ? 'bloom' : 'doom';
    const alternate: ThesisStance = preferred === 'bloom' ? 'doom' : 'bloom';
    const stance = !params.avoidPairs.has(`${topic.topic.trim().toLowerCase()}:${preferred}`)
      ? preferred
      : !params.avoidPairs.has(`${topic.topic.trim().toLowerCase()}:${alternate}`)
        ? alternate
        : null;
    if (!stance) continue;

    const headline =
      stance === 'bloom'
        ? `${topic.topic} momentum looks stronger than consensus thinks`
        : `${topic.topic} optimism could hit a reality check soon`;
    const thesis =
      stance === 'bloom'
        ? `${topic.summary} Everyday expectations still look too cautious, leaving room for a positive surprise.`
        : `${topic.summary} Crowd expectations look stretched, and any setback could trigger a sharp rethink.`;

    ideas.push({
      topic: topic.topic,
      headline,
      thesis,
      stance,
      rawText: `${headline}\n\n${thesis}`,
    });
  }

  return ideas;
}

async function generateMarketDrivenIdeas(params: {
  dateUtc: string;
  topics: PolymarketTopic[];
  catalogMarkets: GammaMarket[];
  avoidPairs: Set<string>;
  targetCount: number;
}): Promise<ThesisSeedCandidate[]> {
  const clusters = selectTopicClustersForSeeding(params.topics, params.catalogMarkets);
  if (clusters.length === 0) return [];

  const desiredTotal = Math.min(8, Math.max(params.targetCount + 2, 4));
  const fallbackIdeas = buildDeterministicFallbackIdeas({
    clusters,
    avoidPairs: params.avoidPairs,
    targetCount: desiredTotal,
  });

  if (!process.env.LLM_API_KEY?.trim()) {
    return fallbackIdeas;
  }

  try {
    const llmRes = await callStructuredJson({
      model: getLlmModel(),
      reasoningEffort: 'low',
      maxTokens: 8_192,
      timeoutMs: 60_000,
      systemPrompt: `You are writing daily current-event conviction cards for everyday readers, inspired by what live prediction markets are tracking right now.
Generate ${desiredTotal} distinct items from the provided market themes.

Rules:
1. FOCUS ON MACRO, CULTURE, TECH & AI, POLITICS, GEOPOLITICS, AND BUSINESS. Avoid crypto/Bitcoin/Ethereum/token themes.
2. Pick a diverse spread of categories (do not repeat the same category twice if other categories are available).
3. Write in plain, engaging human language for an everyday reader:
   - "headline": A crisp, news-style headline summary (6–12 words, plain English, no question marks if a statement works better).
   - "thesis": 1–2 clear sentences explaining the real-world call and why it matters. NEVER mention prediction-market jargon like cents ("26¢"), "YES/NO shares", "odds", "Polymarket", or "Kalshi"—translate the implied view into normal human English.
4. Choose "topic" verbatim from the provided list and balance "stance" between "bloom" (optimistic / upside / happens / succeeds) and "doom" (skeptical / downside / stalls / misses).
5. Avoid repeating any topic+stance pair listed in "alreadySeededToday".
Return JSON: { "theses": [ { "topic": string, "headline": string, "thesis": string, "stance": "doom" | "bloom" } ] }.`,
      userPrompt: JSON.stringify({
        dateUtc: params.dateUtc,
        alreadySeededToday: Array.from(params.avoidPairs),
        marketThemes: clusters.slice(0, 14).map((c) => ({
          topic: c.topic.topic,
          category: c.topic.category,
          summary: c.topic.summary,
          activeCatalysts: c.sampleMarkets.map((m) => ({
            question: m.question,
            consensusYesPct: m.yesCents,
          })),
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
      if (CRYPTO_TOPIC_PATTERN.test(cleanTopic)) continue;

      const pairKey = `${cleanTopic.toLowerCase()}:${item.stance}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      const headline = item.headline.replace(/\s+/g, ' ').trim();
      const thesis = item.thesis.replace(/\s+/g, ' ').trim();
      deduped.push({
        topic: cleanTopic,
        headline,
        thesis,
        stance: item.stance,
        rawText: `${headline}\n\n${thesis}`,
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
 * non-crypto `tweet` theses written in clear human language.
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
          headline: idea.headline,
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
