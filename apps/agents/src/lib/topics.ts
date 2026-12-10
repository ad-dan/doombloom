import {
  DEFAULT_TOPIC_LIST_LIMIT,
  DEFAULT_TOPIC_REFRESH_INTERVAL_MS,
  FALLBACK_TOPICS,
  TOP_TOPIC_BUTTON_COUNT,
  analyzePolymarketEvents,
  computeTopicScore,
  extractSportsEntityFromQuestion,
  fetchActivePolymarketEvents,
  isSportsEvent,
  selectDiverseTopTopics,
  type AnalyzedPolymarketEvent,
  type PolymarketTopic,
  type TopicCategory,
  type TopicsFeedResponse,
} from '@doomorbloom/shared';
import { z } from 'zod';
import { callStructuredJson, getLlmModel } from './llm.js';
import { fetchOpenKalshiMarkets } from './kalshi.js';
import type { GammaMarket } from './polymarket.js';

const TopicCategorySchema = z.enum([
  'Macro',
  'Crypto',
  'Tech & AI',
  'Politics',
  'Geopolitics',
  'Business',
  'Culture',
  'Sports',
  'Markets',
]);

const LlmTopicItemSchema = z.object({
  topic: z.string().min(2).max(40),
  category: TopicCategorySchema,
  summary: z.string().min(8).max(200),
  eventSlugs: z.array(z.string().min(1)).min(1).max(12),
});

const LlmTopicsResponseSchema = z.object({
  topics: z.array(LlmTopicItemSchema).min(5).max(32),
});

export function getTopicRefreshIntervalMs(): number {
  const raw = process.env.TOPIC_REFRESH_INTERVAL_MS?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 60_000 && parsed <= 86_400_000) {
      return parsed;
    }
  }
  return DEFAULT_TOPIC_REFRESH_INTERVAL_MS;
}

const DEFAULT_TOPIC_LLM_SYNTHESIS_INTERVAL_MS = 4 * 60 * 60 * 1000;

export function getTopicLlmSynthesisIntervalMs(): number {
  const raw = process.env.TOPIC_LLM_SYNTHESIS_INTERVAL_MS?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 15 * 60_000 && parsed <= 86_400_000) {
      return parsed;
    }
  }
  return DEFAULT_TOPIC_LLM_SYNTHESIS_INTERVAL_MS;
}

function sanitizeTopicLabel(raw: string): string {
  return raw
    .replace(/&/g, ' ')
    .replace(/[^\p{L}\p{N}\s.\-']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildFeedSnapshot(params: {
  topics: PolymarketTopic[];
  analyzedEventsCount: number;
  analyzedMarketsCount: number;
  source: TopicsFeedResponse['source'];
  refreshIntervalMs: number;
}): TopicsFeedResponse {
  const now = Date.now();
  return {
    topics: params.topics,
    topTopics: selectDiverseTopTopics(params.topics, TOP_TOPIC_BUTTON_COUNT),
    updatedAt: new Date(now).toISOString(),
    nextRefreshAt: new Date(now + params.refreshIntervalMs).toISOString(),
    refreshIntervalMs: params.refreshIntervalMs,
    analyzedEventsCount: params.analyzedEventsCount,
    analyzedMarketsCount: params.analyzedMarketsCount,
    source: params.source,
  };
}

function flattenEventsToGammaMarkets(events: AnalyzedPolymarketEvent[]): GammaMarket[] {
  const byCondition = new Map<string, GammaMarket>();
  for (const ev of events) {
    for (const mkt of ev.markets) {
      const key = mkt.conditionId.toLowerCase();
      if (!byCondition.has(key)) {
        byCondition.set(key, {
          ...mkt,
          retrievalSource: 'catalog',
        });
      }
    }
  }
  return Array.from(byCondition.values());
}

function buildCatalogPromptInput(events: AnalyzedPolymarketEvent[]) {
  const nonSports: AnalyzedPolymarketEvent[] = [];
  const sports: AnalyzedPolymarketEvent[] = [];
  for (const ev of events) {
    if (isSportsEvent(ev)) sports.push(ev);
    else nonSports.push(ev);
  }

  // Balance prompt input across top non-sports themes and top sports futures
  const selected = [...nonSports.slice(0, 26), ...sports.slice(0, 12)];

  return selected.map((e) => {
    const sportsEntities = isSportsEvent(e)
      ? Array.from(
          new Set(
            e.markets
              .map((m) => extractSportsEntityFromQuestion(m.question))
              .filter((v): v is string => Boolean(v)),
          ),
        ).slice(0, 6)
      : [];

    return {
      slug: e.slug,
      title: e.title,
      tags: e.tags.slice(0, 4),
      validMarketCount: e.validMarketCount,
      volume24hrUsd: Math.round(e.volume24hr),
      liquidityUsd: Math.round(e.liquidity),
      sampleQuestions: e.sampleQuestions.slice(0, 2),
      ...(sportsEntities.length > 0 ? { sportsEntities } : {}),
    };
  });
}

async function synthesizeTopicsWithLlm(
  events: AnalyzedPolymarketEvent[],
  deterministicTopics: PolymarketTopic[],
): Promise<PolymarketTopic[] | null> {
  if (!process.env.LLM_API_KEY?.trim() || events.length === 0) {
    return null;
  }

  const eventBySlug = new Map(events.map((e) => [e.slug.toLowerCase(), e]));
  const catalogInput = buildCatalogPromptInput(events);

  const llmModel = getLlmModel();
  const llmRes = await callStructuredJson({
    model: llmModel,
    reasoningEffort: 'none',
    maxTokens: 4_096,
    timeoutMs: 60_000,
    systemPrompt: `You are Bloomer (scout), analyzing live Polymarket prediction markets to generate conviction-bet topics for Doblo.
Given the active Polymarket events below, convert them into 18 to 28 distinct, crisp conviction topics suitable for bullish ("Bloom") vs bearish ("Doom") bets.
Rules:
1. Each "topic" MUST be a short, search-friendly 1-3 word subject (e.g. "Fed Rates", "Bitcoin", "Trump", "NVIDIA", "Iran", "Anthropic", "Arsenal", "Boston Celtics", "Lamine Yamal", "Carlos Alcaraz").
2. Prefer well-known canonical entity/theme names over jargon or abbreviations (use "NVIDIA" for GPU/Jensen Huang markets, "TIME Person of the Year" rather than "TIME POTY", "Fed Rates" rather than "FOMC").
3. Never use "&", "/", parentheses, or full question sentences as a topic name, because the topic string is passed into search and displayed as a button.
4. Deduplicate synonyms (do not output both "Fed" and "Fed Rates", or both "France" and "French Election"), and only attach events whose primary subject matches that topic.
5. Include Sports futures/awards when they distill cleanly into directional team names (e.g. "Arsenal", "Boston Celtics", "Buffalo Bills") or star athletes (e.g. "Lamine Yamal", "Victor Wembanyama", "Carlos Alcaraz") from "sportsEntities"; NEVER output vague generic league names like "Sports" or "NBA" or 1-off head-to-head match lines, and exclude weather forecasts.
6. For each topic, list the exact matching "eventSlugs" from the provided list, assign the best "category", and write a concise 1-sentence "summary" grounded in those markets.
Return JSON: { "topics": [ { "topic": string, "category": "Macro"|"Crypto"|"Tech & AI"|"Politics"|"Geopolitics"|"Business"|"Culture"|"Sports"|"Markets", "summary": string, "eventSlugs": string[] } ] }.`,
    userPrompt: JSON.stringify({ events: catalogInput }),
    schema: LlmTopicsResponseSchema,
  });

  const mergedByKey = new Map<string, PolymarketTopic>();
  const signatureCounts = new Map<string, number>();
  const coveredSampleTitles = new Set<string>();

  for (const item of llmRes.topics) {
    const cleanTopic = sanitizeTopicLabel(item.topic);
    if (cleanTopic.length < 2) continue;

    const matchedEvents: AnalyzedPolymarketEvent[] = [];
    const seenIds = new Set<string>();
    for (const slug of item.eventSlugs) {
      const ev = eventBySlug.get(slug.trim().toLowerCase());
      if (ev && !seenIds.has(ev.id)) {
        seenIds.add(ev.id);
        matchedEvents.push(ev);
      }
    }
    if (matchedEvents.length === 0) continue;

    matchedEvents.sort((a, b) => b.volume24hr - a.volume24hr);
    const signature = matchedEvents
      .map((e) => e.id)
      .sort()
      .join('|');
    const key = cleanTopic.toLowerCase();
    const maxForSignature = item.category === 'Sports' ? 3 : 1;
    const usedSigCount = signatureCounts.get(signature) ?? 0;
    if (mergedByKey.has(key) || usedSigCount >= maxForSignature) continue;
    signatureCounts.set(signature, usedSigCount + 1);
    for (const ev of matchedEvents) coveredSampleTitles.add(ev.title.toLowerCase());

    let marketCount = matchedEvents.reduce((sum, e) => sum + e.validMarketCount, 0);
    let volume24hr = matchedEvents.reduce((sum, e) => sum + e.volume24hr, 0);
    let liquidity = matchedEvents.reduce((sum, e) => sum + e.liquidity, 0);

    // For specific teams/athletes inside multi-contender sports events, attribute matching market metrics
    if (item.category === 'Sports') {
      const matchingMarkets = matchedEvents.flatMap((e) =>
        e.markets.filter((m) => m.question.toLowerCase().includes(key)),
      );
      if (matchingMarkets.length > 0) {
        marketCount = matchingMarkets.length;
        volume24hr = matchingMarkets.reduce((sum, m) => sum + m.volume24hr, 0);
        liquidity = matchingMarkets.reduce((sum, m) => sum + m.liquidity, 0);
      }
    }

    mergedByKey.set(key, {
      topic: cleanTopic,
      category: item.category as TopicCategory,
      summary: item.summary.trim(),
      marketCount,
      volume24hr: Math.round(volume24hr),
      liquidity: Math.round(liquidity),
      score: computeTopicScore({
        topic: cleanTopic,
        volume24hr,
        liquidity,
        eventCount: matchedEvents.length,
        marketCount,
      }),
      sampleMarkets: matchedEvents.slice(0, 3).map((e) => e.title),
    });
  }

  // Supplement with top deterministic Polymarket topics not already covered by LLM clusters
  for (const det of deterministicTopics) {
    if (mergedByKey.size >= DEFAULT_TOPIC_LIST_LIMIT) break;
    const key = det.topic.toLowerCase();
    if (mergedByKey.has(key)) continue;
    const alreadyCovered =
      det.category !== 'Sports' &&
      det.sampleMarkets.length > 0 &&
      det.sampleMarkets.every((title) => coveredSampleTitles.has(title.toLowerCase()));
    if (alreadyCovered) continue;

    mergedByKey.set(key, {
      ...det,
    });
  }

  const combined = Array.from(mergedByKey.values()).sort(
    (a, b) => b.score - a.score || b.volume24hr - a.volume24hr,
  );
  return combined.length >= TOP_TOPIC_BUTTON_COUNT ? combined.slice(0, DEFAULT_TOPIC_LIST_LIMIT) : null;
}

/**
 * Generates, caches, and periodically refreshes Polymarket-derived conviction topics
 * along with a deep in-memory catalog of active liquid binary markets for `scout`.
 */
export class TopicCatalogService {
  private cachedFeed: TopicsFeedResponse | null = null;
  private cachedMarkets: GammaMarket[] = [];
  private cachedLlmTopics: PolymarketTopic[] | null = null;
  private lastLlmSynthesisAt = 0;
  private inFlightRefresh: Promise<TopicsFeedResponse> | null = null;

  async getTopics(forceRefresh = false): Promise<TopicsFeedResponse> {
    if (!forceRefresh && this.cachedFeed) {
      const expiresAt = Date.parse(this.cachedFeed.nextRefreshAt);
      if (Number.isFinite(expiresAt) && Date.now() < expiresAt && this.cachedFeed.source !== 'fallback') {
        return this.cachedFeed;
      }
    }
    return this.refreshTopics(forceRefresh);
  }

  getCachedSnapshot(): TopicsFeedResponse | null {
    return this.cachedFeed;
  }

  getCachedMarkets(): GammaMarket[] {
    return this.cachedMarkets;
  }

  async ensureMarketsLoaded(): Promise<GammaMarket[]> {
    if (this.cachedMarkets.length > 0) {
      return this.cachedMarkets;
    }
    // Wait briefly for an active refresh without stalling deposit execution on slow LLM topic pills
    await Promise.race([
      this.getTopics(false).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
    ]);
    return this.cachedMarkets;
  }

  async refreshTopics(forceLlm = false): Promise<TopicsFeedResponse> {
    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    const promise = this.runRefresh(forceLlm).finally(() => {
      this.inFlightRefresh = null;
    });
    this.inFlightRefresh = promise;
    return promise;
  }

  private async runRefresh(forceLlm: boolean): Promise<TopicsFeedResponse> {
    const refreshIntervalMs = getTopicRefreshIntervalMs();

    try {
      // Deep 15-minute scan: up to 600 Polymarket events + open Kalshi binary markets
      const [{ events, totalValidMarkets }, kalshiCatalog] = await Promise.all([
        fetchActivePolymarketEvents({
          volumePages: 6,
          liquidityPages: 2,
          pageSize: 100,
          concurrency: 2,
          timeoutMs: 25_000,
        }),
        fetchOpenKalshiMarkets(60).catch(() => []),
      ]);
      const polyCatalog = flattenEventsToGammaMarkets(events);
      const kalshiAsGamma: GammaMarket[] = kalshiCatalog.map((km) => ({
        id: km.ticker,
        conditionId: km.conditionId,
        slug: km.slug,
        eventSlug: km.eventTicker,
        eventTitle: km.eventTitle,
        tags: [km.category].filter(Boolean),
        question: km.question,
        description: km.eventTitle,
        outcomes: ['Yes', 'No'],
        yesPrice: km.yesPrice,
        noPrice: km.noPrice,
        liquidity: km.liquidity,
        volume24hr: km.volume24hr,
        active: km.active,
        closed: km.closed,
        endDate: km.endDate,
        retrievalSource: 'catalog',
      }));
      this.cachedMarkets = [...polyCatalog, ...kalshiAsGamma];

      const deterministic = analyzePolymarketEvents(events, DEFAULT_TOPIC_LIST_LIMIT);

      // Seed cache immediately with deterministic Gamma topics so concurrent readers don't stall on LLM
      if (deterministic.length >= TOP_TOPIC_BUTTON_COUNT && !this.cachedFeed) {
        this.cachedFeed = buildFeedSnapshot({
          topics: deterministic,
          analyzedEventsCount: events.length,
          analyzedMarketsCount: totalValidMarkets,
          source: 'gamma',
          refreshIntervalMs,
        });
      }

      let finalTopics = deterministic;
      let source: TopicsFeedResponse['source'] =
        deterministic.length >= TOP_TOPIC_BUTTON_COUNT ? 'gamma' : 'fallback';

      const llmSynthesisIntervalMs = getTopicLlmSynthesisIntervalMs();
      const llmDue =
        forceLlm ||
        !this.cachedLlmTopics ||
        Date.now() - this.lastLlmSynthesisAt >= llmSynthesisIntervalMs;

      if (llmDue) {
        try {
          const llmTopics = await synthesizeTopicsWithLlm(events, deterministic);
          if (llmTopics && llmTopics.length >= TOP_TOPIC_BUTTON_COUNT) {
            this.cachedLlmTopics = llmTopics;
            this.lastLlmSynthesisAt = Date.now();
            finalTopics = llmTopics;
            source = 'llm+gamma';
          }
        } catch (llmErr) {
          console.warn('[topics] LLM topic synthesis fallback to deterministic Gamma analysis:', llmErr);
        }
      } else if (this.cachedLlmTopics && this.cachedLlmTopics.length >= TOP_TOPIC_BUTTON_COUNT) {
        finalTopics = this.cachedLlmTopics;
        source = 'llm+gamma';
      }

      if (finalTopics.length < TOP_TOPIC_BUTTON_COUNT) {
        if (this.cachedFeed && this.cachedFeed.source !== 'fallback') {
          return this.cachedFeed;
        }
        finalTopics = [...FALLBACK_TOPICS];
        source = 'fallback';
      }

      const feed = buildFeedSnapshot({
        topics: finalTopics,
        analyzedEventsCount: events.length,
        analyzedMarketsCount: totalValidMarkets,
        source,
        refreshIntervalMs,
      });
      this.cachedFeed = feed;
      console.log(
        `[topics] Refreshed ${feed.topics.length} topics (${feed.source}) from ${events.length} events / ${totalValidMarkets} markets (cached ${this.cachedMarkets.length} markets). Top 5: ${feed.topTopics.map((t) => t.topic).join(', ')}`,
      );
      return feed;
    } catch (err) {
      console.warn('[topics] Polymarket topic refresh failed:', err);
      if (this.cachedFeed) {
        return this.cachedFeed;
      }
      const fallbackFeed = buildFeedSnapshot({
        topics: [...FALLBACK_TOPICS],
        analyzedEventsCount: 0,
        analyzedMarketsCount: 0,
        source: 'fallback',
        refreshIntervalMs,
      });
      this.cachedFeed = fallbackFeed;
      return fallbackFeed;
    }
  }
}
