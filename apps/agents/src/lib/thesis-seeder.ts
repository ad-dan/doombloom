import {
  POLYMARKET_GAMMA_BASE_URL,
  normalizeGammaMarket,
  type PolymarketTopic,
  type RawGammaEventPayload,
  type ThesisLegBlueprint,
  type ThesisRecord,
  type ThesisStance,
} from '@doomorbloom/shared';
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

const BORING_OR_UNWANTED_PATTERN =
  /\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|ripple|doge|satoshi|sbf|token|airdrop|fdv|trump|biden|presidential|election|senate|congress|parliament|fed|fomc|interest rate|inflation|tariff|ceasefire|nato|ukraine|russia|israel|iran|rental price|h100|h200|b200|b300|10-q|time person of the year|tweets?\s+(?:december|january|november)|#\s*tweets|pro football|nba:|nfl|fifa|premier league|murder|homicide|convicted|divorce|pregnant|wedding|affairs|arrested|charged|spotify|billboard|grammy|grammys|bad bunny|taylor swift|eesti laul|riemann|millennium prize|p vs bqp|p vs np|factoring|measles|plague|clavicular|yarmulke|jesus christ|rescheduled|hottest years|natural disaster|meteor strike|trump space academy)\b/i;

const CRYPTO_TOPIC_PATTERN =
  /\b(crypto|bitcoin|btc|ethereum|eth|solana|sol|xrp|ripple|doge|dogecoin|memecoin|defi|altcoin|sui|avax|chainlink|stablecoin|token|airdrop|fdv|etf)\b/i;

const SeedIdeaSchema = z.object({
  topic: z.string().min(2).max(60),
  headline: z.string().min(8).max(120),
  thesis: z.string().min(20).max(320),
  stance: z.enum(['doom', 'bloom']),
  searchHint: z.string().min(2).max(80).optional(),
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
  searchHint?: string;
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

interface ExcitingEventSummary {
  slug: string;
  title: string;
  vibe: 'ai_race' | 'tech_drama' | 'blockbusters' | 'gaming' | 'space_scifi';
  tags: string[];
  volume24hr: number;
  totalVolume: number;
  fromPrioritySearch?: boolean;
  sampleMarkets: Array<{
    question: string;
    yesPct: number;
    endDate: string | null;
  }>;
}

function classifyCultureVibe(
  title: string,
  tagSlugs: string[],
): ExcitingEventSummary['vibe'] {
  const hay = `${title} ${tagSlugs.join(' ')}`.toLowerCase();
  if (/\b(gta|game|gaming|elden|mrbeast|jynxzi|kai cenat|game awards)\b/.test(hay)) {
    return 'gaming';
  }
  if (/\b(movie|box office|dunesday|dune|avengers|spider-man|hunger games|odyssey|oscar|bond)\b/.test(hay)) {
    return 'blockbusters';
  }
  if (/\b(space|spacex|moon|alien|starship|mars|ufo|curve25519|cryptography|cloudflare)\b/.test(hay)) {
    return 'space_scifi';
  }
  if (/\b(china|chinese|deepseek|best ai|claude|openai|anthropic|arena score|ai bubble|blackwell)\b/.test(hay)) {
    return 'ai_race';
  }
  return 'tech_drama';
}

async function fetchExcitingCulturePool(): Promise<{
  events: ExcitingEventSummary[];
  markets: GammaMarket[];
}> {
  const tagQueries: Array<{ tagSlug: string; order: 'volume24hr' | 'volume'; limit: number }> = [
    { tagSlug: 'ai', order: 'volume24hr', limit: 30 },
    { tagSlug: 'tech', order: 'volume24hr', limit: 30 },
    { tagSlug: 'big-tech', order: 'volume24hr', limit: 25 },
    { tagSlug: 'movies', order: 'volume', limit: 25 },
    { tagSlug: 'dunesday', order: 'volume', limit: 10 },
    { tagSlug: 'gaming', order: 'volume', limit: 20 },
    { tagSlug: 'awards', order: 'volume', limit: 15 },
    { tagSlug: 'space', order: 'volume', limit: 15 },
  ];

  const searchTerms = ['China AI', 'Jensen Huang', 'Dunesday', 'Dune', 'Spider-Man', 'GTA VI'];

  const [tagResponses, searchResponses] = await Promise.all([
    Promise.all(
      tagQueries.map(async (q) => {
        try {
          const url = `${POLYMARKET_GAMMA_BASE_URL}/events?active=true&closed=false&tag_slug=${encodeURIComponent(
            q.tagSlug,
          )}&order=${q.order}&ascending=false&limit=${q.limit}`;
          const res = await fetch(url, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(12_000),
          });
          if (!res.ok) return [] as Array<RawGammaEventPayload & { volume?: number | string }>;
          const data = await res.json();
          return Array.isArray(data)
            ? (data as Array<RawGammaEventPayload & { volume?: number | string }>)
            : [];
        } catch {
          return [] as Array<RawGammaEventPayload & { volume?: number | string }>;
        }
      }),
    ),
    Promise.all(
      searchTerms.map(async (term) => {
        try {
          const url = `${POLYMARKET_GAMMA_BASE_URL}/public-search?q=${encodeURIComponent(
            term,
          )}&events_status=active&limit_per_type=12`;
          const res = await fetch(url, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(10_000),
          });
          if (!res.ok) return [] as Array<RawGammaEventPayload & { volume?: number | string }>;
          const data = (await res.json()) as {
            events?: Array<RawGammaEventPayload & { volume?: number | string }>;
          };
          return Array.isArray(data?.events) ? data.events : [];
        } catch {
          return [] as Array<RawGammaEventPayload & { volume?: number | string }>;
        }
      }),
    ),
  ]);

  const seenEventIds = new Set<string>();
  const events: ExcitingEventSummary[] = [];
  const marketByCondition = new Map<string, GammaMarket>();

  for (let bIdx = 0; bIdx < searchResponses.length + tagResponses.length; bIdx++) {
    const isFromSearch = bIdx < searchResponses.length;
    const batch = isFromSearch
      ? searchResponses[bIdx]
      : tagResponses[bIdx - searchResponses.length];
    for (const rawEv of batch) {
      const id = rawEv.id != null ? String(rawEv.id) : rawEv.slug ?? '';
      const title = (rawEv.title ?? '').trim();
      const slug = (rawEv.slug ?? '').trim();
      if (!id || !title || !slug || seenEventIds.has(id)) continue;
      seenEventIds.add(id);

      if (BORING_OR_UNWANTED_PATTERN.test(title)) continue;

      const tags = (rawEv.tags ?? [])
        .map((t) => String(t.label ?? t.slug ?? '').trim())
        .filter(Boolean);
      const tagSlugs = (rawEv.tags ?? [])
        .map((t) => String(t.slug ?? t.label ?? '').trim().toLowerCase())
        .filter(Boolean);

      const validMarkets: GammaMarket[] = [];
      for (const rawMkt of rawEv.markets ?? []) {
        const norm = normalizeGammaMarket(rawMkt, {
          eventSlug: slug,
          eventTitle: title,
          tags,
          minLiquidity: isFromSearch ? 50 : 200,
        });
        if (!norm) continue;
        if (norm.yesPrice < 0.04 || norm.yesPrice > 0.96) continue;
        if (!hasSufficientRunway(norm.endDate, MIN_CANDIDATE_RUNWAY_MS)) continue;
        if (BORING_OR_UNWANTED_PATTERN.test(norm.question)) continue;

        const gm: GammaMarket = { ...norm, retrievalSource: 'catalog' };
        validMarkets.push(gm);
        const condKey = gm.conditionId.toLowerCase();
        if (!marketByCondition.has(condKey)) {
          marketByCondition.set(condKey, gm);
        }
      }

      if (validMarkets.length === 0) continue;

      const sortedSample = [...validMarkets]
        .sort(
          (a, b) =>
            Math.abs(a.yesPrice - 0.5) - Math.abs(b.yesPrice - 0.5) ||
            b.volume24hr - a.volume24hr,
        )
        .slice(0, 4);

      events.push({
        slug,
        title,
        vibe: classifyCultureVibe(title, tagSlugs),
        tags: tags.slice(0, 5),
        volume24hr: Math.round(Number(rawEv.volume24hr ?? 0) || 0),
        totalVolume: Math.round(Number(rawEv.volume ?? 0) || 0),
        fromPrioritySearch: isFromSearch,
        sampleMarkets: sortedSample.map((m) => ({
          question: m.question,
          yesPct: Math.round(m.yesPrice * 100),
          endDate: m.endDate,
        })),
      });
    }
  }

  events.sort((a, b) => {
    const scoreA = a.volume24hr * 4 + a.totalVolume * 0.05 + (a.fromPrioritySearch ? 25_000 : 0);
    const scoreB = b.volume24hr * 4 + b.totalVolume * 0.05 + (b.fromPrioritySearch ? 25_000 : 0);
    return scoreB - scoreA;
  });

  const byVibe = new Map<ExcitingEventSummary['vibe'], ExcitingEventSummary[]>();
  for (const ev of events) {
    const arr = byVibe.get(ev.vibe) ?? [];
    arr.push(ev);
    byVibe.set(ev.vibe, arr);
  }

  const diversified: ExcitingEventSummary[] = [];
  const vibeOrder: ExcitingEventSummary['vibe'][] = [
    'blockbusters',
    'ai_race',
    'tech_drama',
    'gaming',
    'space_scifi',
  ];
  let depth = 0;
  while (diversified.length < 30) {
    let added = false;
    for (const v of vibeOrder) {
      const arr = byVibe.get(v);
      if (arr && depth < arr.length) {
        diversified.push(arr[depth]);
        added = true;
        if (diversified.length >= 30) break;
      }
    }
    if (!added) break;
    depth++;
  }

  return {
    events: diversified,
    markets: Array.from(marketByCondition.values()),
  };
}

function buildFallbackExcitingIdeas(params: {
  events: ExcitingEventSummary[];
  fallbackTopics: PolymarketTopic[];
  avoidPairs: Set<string>;
  targetCount: number;
}): ThesisSeedCandidate[] {
  const ideas: ThesisSeedCandidate[] = [];

  for (let i = 0; i < params.events.length && ideas.length < params.targetCount; i++) {
    const ev = params.events[i];
    const topic = ev.title.length <= 36 ? ev.title : ev.tags[0] || ev.title.slice(0, 36);
    const preferred: ThesisStance = i % 2 === 0 ? 'bloom' : 'doom';
    const pairKey = `${topic.trim().toLowerCase()}:${preferred}`;
    if (params.avoidPairs.has(pairKey)) continue;

    const sampleQ = ev.sampleMarkets[0]?.question ?? ev.title;
    const headline =
      preferred === 'bloom'
        ? `${topic} is about to surprise everyone`
        : `The hype around ${topic} is getting ahead of reality`;
    const thesis =
      preferred === 'bloom'
        ? `People are sleeping on how big this could get — "${sampleQ}" has way more momentum than most expect.`
        : `Everyone assumes the best-case scenario here, but "${sampleQ}" looks way harder to pull off in practice.`;

    ideas.push({
      topic,
      headline,
      thesis,
      stance: preferred,
      rawText: `${headline}\n\n${thesis}`,
      searchHint: ev.title,
    });
  }

  if (ideas.length === 0) {
    for (let i = 0; i < params.fallbackTopics.length && ideas.length < params.targetCount; i++) {
      const t = params.fallbackTopics[i];
      if (CRYPTO_TOPIC_PATTERN.test(t.topic) || BORING_OR_UNWANTED_PATTERN.test(t.topic)) continue;
      const stance: ThesisStance = i % 2 === 0 ? 'bloom' : 'doom';
      const headline = `${t.topic} is setting up for a big moment`;
      const thesis = `${t.summary} Tech and internet buzz around ${t.topic} points toward a noticeable shift ahead.`;
      ideas.push({
        topic: t.topic,
        headline,
        thesis,
        stance,
        rawText: `${headline}\n\n${thesis}`,
      });
    }
  }

  return ideas;
}

async function generateExcitingIdeas(params: {
  dateUtc: string;
  excitingEvents: ExcitingEventSummary[];
  fallbackTopics: PolymarketTopic[];
  avoidPairs: Set<string>;
  targetCount: number;
}): Promise<ThesisSeedCandidate[]> {
  const desiredTotal = Math.min(8, Math.max(params.targetCount + 2, 6));
  const fallbackIdeas = buildFallbackExcitingIdeas({
    events: params.excitingEvents,
    fallbackTopics: params.fallbackTopics,
    avoidPairs: params.avoidPairs,
    targetCount: desiredTotal,
  });

  if (!process.env.LLM_API_KEY?.trim() || params.excitingEvents.length === 0) {
    return fallbackIdeas;
  }

  try {
    const llmRes = await callStructuredJson({
      model: getLlmModel(),
      reasoningEffort: 'low',
      maxTokens: 8_192,
      timeoutMs: 60_000,
      systemPrompt: `You curate daily, high-signal conviction takes for a tech-savvy / internet-native / cryptobro-friendly audience.
Pick ${desiredTotal} exciting, debate-worthy events from "excitingEvents" spanning:
- Blockbusters & sci-fi (e.g. Dunesday / Dune 3 vs Avengers: Doomsday, Spider-Man: Brand New Day, Oscars)
- Gaming (e.g. GTA VI sales/Online, Game of the Year)
- Silicon Valley & AI wars (e.g. Jensen Huang's fate at NVIDIA, China's AI race vs US labs, OpenAI IPO, Anthropic, AI bubble, Tesla-SpaceX merger)
- Wild sci-tech / space / security (e.g. SpaceX Starship, aliens disclosure, Cloudflare encryption)

AVOID dry macro/politics (Fed rates, elections, tariffs), pure crypto token price bets, celebrity wedding/dating gossip, and pop music charts.

Rules:
1. EVERY item must come from a real event in "excitingEvents", spread across multiple vibes (ai_race, tech_drama, blockbusters, gaming, space_scifi).
2. Write in sharp, declarative, human English—NEVER write question marks in "headline", NEVER use betting jargon ("26¢", "odds", "YES/NO", "Polymarket", "Kalshi"), and NEVER contradict your own stance:
   - "topic": Short 1–4 word label (e.g. "Dunesday", "Jensen Huang", "China AI Lead", "GTA VI", "Spider-Man: Brand New Day", "Tesla-SpaceX", "Aliens").
   - "headline": Bold, declarative 6–12 word headline statement (NO question marks! e.g. "Dunesday will crush Barbenheimer's opening weekend", "Jensen Huang is staying put as NVIDIA CEO", "China's AI labs will close the frontier gap this year").
   - "thesis": 1–2 conversational sentences clearly backing up THAT exact headline and stance so a reader immediately knows whether to APE (agree) or FADE (disagree).
   - "searchHint": Exact event title or core phrase from "excitingEvents" so our market matcher finds those exact markets.
3. Make sure "stance" matches the take unambiguously: "bloom" = bullish / yes / happens / succeeds / stays on top; "doom" = bearish / skeptical / no / fails / steps down / misses. Balance between "bloom" and "doom".
4. Avoid repeating any topic+stance pair in "alreadySeededToday".
Return JSON: { "theses": [ { "topic": string, "headline": string, "thesis": string, "stance": "doom" | "bloom", "searchHint": string } ] }.`,
      userPrompt: JSON.stringify({
        dateUtc: params.dateUtc,
        alreadySeededToday: Array.from(params.avoidPairs),
        excitingEvents: params.excitingEvents.slice(0, 26),
      }),
      schema: SeedIdeasResponseSchema,
    });

    const deduped: ThesisSeedCandidate[] = [];
    const seenPairs = new Set<string>();

    for (const item of llmRes.theses) {
      const cleanTopic = item.topic.replace(/\s+/g, ' ').trim();
      if (BORING_OR_UNWANTED_PATTERN.test(cleanTopic)) continue;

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
        searchHint: item.searchHint?.trim(),
      });
    }

    return deduped.length > 0 ? deduped : fallbackIdeas;
  } catch (err) {
    console.warn('[thesis-seeder] LLM seed generation failed, using culture fallback:', err);
    return fallbackIdeas;
  }
}

/**
 * Retires stale un-traded seeded theses and populates today's feed with exciting,
 * tech-culture, AI-race, blockbuster, and gaming theses backed by live Polymarket/Kalshi markets.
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

  const [feed, excitingPool] = await Promise.all([
    params.warden.topicCatalog.getTopics(false),
    fetchExcitingCulturePool(),
  ]);
  const baseCatalog = await params.warden.topicCatalog.ensureMarketsLoaded();

  if (excitingPool.events.length === 0 && feed.source === 'fallback' && baseCatalog.length === 0) {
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

  const ideas = await generateExcitingIdeas({
    dateUtc,
    excitingEvents: excitingPool.events,
    fallbackTopics: feed.topics,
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
      const prioritizedExtra = matchCatalogMarkets(
        excitingPool.markets,
        [idea.topic, ...(idea.searchHint ? [idea.searchHint] : []), idea.headline],
        { minLiquidity: 200, limit: 24 },
      );

      const drafted = await runDraftPipeline({
        warden: params.warden,
        entryMode: 'tweet',
        rawText: idea.searchHint ? `${idea.rawText} (${idea.searchHint})` : idea.rawText,
        topic: idea.topic,
        stance: idea.stance,
        userAddress: wardenPubkey,
        isPublic: true,
        persistOpenThesis: false,
        extraCatalogMarkets:
          prioritizedExtra.length > 0 ? prioritizedExtra : excitingPool.markets,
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

      const allCryptoFallback = healthyLegs.every((leg) =>
        /\b(btc|bitcoin|eth|ethereum|sol|solana|gold)\b/i.test(leg.question),
      );
      if (allCryptoFallback && !CRYPTO_TOPIC_PATTERN.test(idea.topic)) {
        errors.push(
          `Skipped "${idea.topic}" (${idea.stance}): only matched unrelated crypto/commodity fallback pools.`,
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
