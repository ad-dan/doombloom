import type {
  CriticVerdict,
  MarketSourceType,
  PolymarketTopic,
  ThesisLegBlueprint,
  ThesisStance,
} from '@doomorbloom/shared';
import type { WardenService } from '../agents/warden.js';
import { normalizeWeightsTo10000, isHumanReadableDevnetMarket } from '../agents/scout.js';
import { tryCallDecisions } from './decisions.js';
import { runDraftPipeline } from './draft-pipeline.js';
import { matchCatalogMarkets, type GammaMarket } from './polymarket.js';
import type { DevnetPmAmmMarket } from './pm-amm.js';
import { getSolMarketsByTopic, getSupabaseClient } from './supabase.js';

/**
 * Shared Topic → Markets index used by Doblo (thesis drafting) and Stan (topic LP).
 *
 * Refreshed in the background after every topic-catalog refresh:
 *  1. For every curated topic, collect ALL strong matching markets (Devnet pm-AMM pools,
 *     topic-tagged `sol_markets`, Polymarket + Kalshi catalog) and score relevance +
 *     Bloom-side polarity once with the Decisions model.
 *  2. Pre-build Bloom and Doom thesis baskets per topic so quick-conviction clicks are instant.
 *
 * Slow-changing data (membership, polarity, narratives) is cached; prices / pool liveness are
 * re-hydrated from live in-memory caches at read time.
 */

export interface IndexedTopicMarket {
  conditionId: string;
  marketSlug: string;
  question: string;
  eventSlug: string | null;
  sourceType: MarketSourceType;
  origin: 'devnet' | 'polymarket' | 'kalshi';
  yesPrice: number;
  noPrice: number;
  liquidity: number;
  volume24hr: number;
  expiryTs: string | null;
  marketPda: string | null;
  marketIdHex: string | null;
  onchainMarketId: number | null;
  creatorAuthority: string | null;
  /** 0..1 relevance to the topic. */
  relevance: number;
  /** Side a bullish ("bloom") holder should buy; doom = opposite. */
  bloomSide: 'YES' | 'NO';
  sideConfidence: number;
}

export interface CachedTopicThesis {
  topic: string;
  stance: ThesisStance;
  causalNarrative: string;
  counterTake: string;
  verdict: CriticVerdict;
  summary: string;
  legs: ThesisLegBlueprint[];
  builtAt: string;
}

export interface TopicIndexEntry {
  key: string;
  topic: string;
  category: string | null;
  summary: string | null;
  curated: boolean;
  markets: IndexedTopicMarket[];
  marketsBuiltAt: string | null;
  theses: Partial<Record<ThesisStance, CachedTopicThesis>>;
}

export interface TopicIndexStatus {
  topics: number;
  curatedTopics: number;
  totalMarkets: number;
  readyTheses: number;
  lastMarketRefreshAt: string | null;
  lastThesisRefreshAt: string | null;
  marketRefreshInFlight: boolean;
  thesisRefreshInFlight: boolean;
  persistence: 'supabase' | 'memory';
}

const TABLE = 'sol_topic_index';
const MAX_CANDIDATES_PER_TOPIC = 30; // 2 decision questions each → 60 (< 250 batch cap)
const MIN_RELEVANCE = 0.45;
const LEG_MIN_RUNWAY_MS = 30 * 60 * 1000;
const NEGATIVE_KEYWORDS = [
  'leave', 'out ', 'out?', 'resign', 'impeach', 'recession', 'crash', 'default', 'bankrupt',
  'ban ', 'below', 'drop', 'lose', 'fail', 'arrest', 'indict', 'fire', 'remove', 'cut ', '<',
];

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]?.trim());
  return Number.isFinite(raw) && raw >= min && raw <= max ? Math.round(raw) : fallback;
}

export function normalizeTopicKey(topic: string): string {
  return topic.trim().toLowerCase().replace(/\s+/g, ' ');
}

function marketIndexTtlMs(): number {
  return envInt('TOPIC_MARKET_INDEX_TTL_MS', 6 * 60 * 60 * 1000, 15 * 60 * 1000, 24 * 60 * 60 * 1000);
}

function thesisTtlMs(): number {
  return envInt('TOPIC_THESIS_TTL_MS', 6 * 60 * 60 * 1000, 15 * 60 * 1000, 24 * 60 * 60 * 1000);
}

function isFresh(iso: string | null | undefined, ttlMs: number): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && Date.now() - t < ttlMs;
}

function hasRunway(expiryTs: string | null | undefined, minMs: number): boolean {
  if (!expiryTs) return true;
  const t = Date.parse(expiryTs);
  return !Number.isFinite(t) || t - Date.now() >= minMs;
}

function topicTokens(topic: string): string[] {
  return normalizeTopicKey(topic)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

function matchesTopic(topic: string, text: string): boolean {
  const hay = text.toLowerCase();
  const key = normalizeTopicKey(topic);
  if (key && hay.includes(key)) return true;
  const toks = topicTokens(topic);
  return toks.length > 0 && toks.every((t) => (t.length <= 3 ? new RegExp(`\\b${t}\\b`).test(hay) : hay.includes(t)));
}

function heuristicBloomSide(question: string): 'YES' | 'NO' {
  const q = question.toLowerCase();
  return NEGATIVE_KEYWORDS.some((kw) => q.includes(kw)) ? 'NO' : 'YES';
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, idx: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const idx = next++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

export class TopicMarketIndex {
  private entries = new Map<string, TopicIndexEntry>();
  private marketRefreshInFlight: Promise<void> | null = null;
  private thesisRefreshInFlight: Promise<void> | null = null;
  private lastMarketRefreshAt: string | null = null;
  private lastThesisRefreshAt: string | null = null;
  private persistenceAvailable = true;
  private loadedFromStore = false;

  constructor(private readonly warden: WardenService) {}

  // ---------------------------------------------------------------------------
  // Read API (hot path)
  // ---------------------------------------------------------------------------

  getEntry(topic: string): TopicIndexEntry | null {
    return this.entries.get(normalizeTopicKey(topic)) ?? null;
  }

  listEntries(): TopicIndexEntry[] {
    return Array.from(this.entries.values());
  }

  /** Indexed markets for a topic with prices re-hydrated from live caches; expired ones dropped. */
  getLiveMarkets(topic: string, opts?: { minRunwayMs?: number }): IndexedTopicMarket[] {
    const entry = this.getEntry(topic);
    if (!entry) return [];
    const minRunway = opts?.minRunwayMs ?? LEG_MIN_RUNWAY_MS;
    const devnetByPda = this.devnetByPda();
    const catalogByCond = this.catalogByCondition();

    const out: IndexedTopicMarket[] = [];
    for (const m of entry.markets) {
      if (m.marketPda) {
        const live = devnetByPda.get(m.marketPda);
        if (live) {
          out.push({
            ...m,
            yesPrice: live.yesPrice,
            noPrice: live.noPrice,
            liquidity: Math.round(live.lEff),
            expiryTs: live.expiryIso,
          });
          continue;
        }
        // Pool no longer active on Devnet → fall through to off-chain mirror if any.
      }
      const cat = catalogByCond.get(m.conditionId.toLowerCase());
      const merged = cat
        ? { ...m, yesPrice: cat.yesPrice, noPrice: cat.noPrice, liquidity: cat.liquidity, volume24hr: cat.volume24hr }
        : m;
      if (m.marketPda && !cat) continue; // dead pool without an off-chain mirror
      if (!hasRunway(merged.expiryTs, minRunway)) continue;
      if (merged.yesPrice < 0.02 || merged.yesPrice > 0.98) continue;
      out.push(
        m.marketPda
          ? {
              ...merged,
              origin: m.conditionId.startsWith('kalshi:') ? 'kalshi' : 'polymarket',
              marketPda: null,
              marketIdHex: null,
              onchainMarketId: null,
              creatorAuthority: null,
            }
          : merged,
      );
    }
    return out;
  }

  /** Indexed markets as Gamma-shaped catalog rows (for scout `extraCatalogMarkets`). */
  getCatalogMarkets(topic: string): GammaMarket[] {
    return this.getLiveMarkets(topic)
      .filter((m) => m.origin !== 'devnet')
      .map((m) => ({
        id: m.conditionId,
        conditionId: m.conditionId,
        slug: m.marketSlug,
        eventSlug: m.eventSlug ?? m.marketSlug,
        eventTitle: m.question,
        tags: [],
        question: m.question,
        description: '',
        outcomes: ['Yes', 'No'],
        yesPrice: m.yesPrice,
        noPrice: m.noPrice,
        liquidity: m.liquidity,
        volume24hr: m.volume24hr,
        active: true,
        closed: false,
        endDate: m.expiryTs,
        retrievalSource: 'direct',
      }));
  }

  /**
   * Returns a ready-to-trade cached thesis for (topic, stance) with live prices, or null.
   * Legs that expired / lost their pool are dropped and weights renormalized.
   */
  getReadyThesis(topic: string, stance: ThesisStance): CachedTopicThesis | null {
    const entry = this.getEntry(topic);
    const cached = entry?.theses[stance];
    if (!cached || !isFresh(cached.builtAt, thesisTtlMs())) return null;

    const devnetByPda = this.devnetByPda();
    const catalogByCond = this.catalogByCondition();
    const healthy: ThesisLegBlueprint[] = [];

    for (const leg of cached.legs) {
      if (!hasRunway(leg.expiryTs, LEG_MIN_RUNWAY_MS)) continue;
      let yesPrice: number | null = null;
      if (leg.marketPda) {
        const live = devnetByPda.get(leg.marketPda);
        if (!live) continue;
        yesPrice = live.yesPrice;
      } else {
        const cat = catalogByCond.get(leg.conditionId.toLowerCase());
        if (cat) yesPrice = cat.yesPrice;
      }
      const entryPrice =
        yesPrice === null ? leg.entryPrice : leg.side === 'YES' ? yesPrice : Number((1 - yesPrice).toFixed(4));
      if (entryPrice < 0.02 || entryPrice > 0.98) continue;
      healthy.push({ ...leg, entryPrice });
    }

    if (healthy.length === 0) return null;
    if (healthy.length < cached.legs.length) {
      const weights = normalizeWeightsTo10000(healthy.map((l) => l.weightBps));
      healthy.forEach((l, i) => (l.weightBps = weights[i]));
    }
    return { ...cached, legs: healthy };
  }

  /** Stores a freshly drafted quick thesis so the next click on the same topic/stance is instant. */
  rememberThesis(thesis: Omit<CachedTopicThesis, 'builtAt'>): void {
    const key = normalizeTopicKey(thesis.topic);
    if (!key) return;
    const entry = this.entries.get(key) ?? this.blankEntry(thesis.topic, false);
    entry.theses[thesis.stance] = { ...thesis, builtAt: new Date().toISOString() };
    this.entries.set(key, entry);
    void this.persist([entry]);
  }

  getStatus(): TopicIndexStatus {
    let totalMarkets = 0;
    let readyTheses = 0;
    let curated = 0;
    for (const e of this.entries.values()) {
      totalMarkets += e.markets.length;
      if (e.curated) curated++;
      for (const s of ['bloom', 'doom'] as const) {
        if (e.theses[s] && isFresh(e.theses[s]!.builtAt, thesisTtlMs())) readyTheses++;
      }
    }
    return {
      topics: this.entries.size,
      curatedTopics: curated,
      totalMarkets,
      readyTheses,
      lastMarketRefreshAt: this.lastMarketRefreshAt,
      lastThesisRefreshAt: this.lastThesisRefreshAt,
      marketRefreshInFlight: Boolean(this.marketRefreshInFlight),
      thesisRefreshInFlight: Boolean(this.thesisRefreshInFlight),
      persistence: this.persistenceAvailable ? 'supabase' : 'memory',
    };
  }

  // ---------------------------------------------------------------------------
  // Background refresh
  // ---------------------------------------------------------------------------

  /** Loads the persisted index so restarts are warm. Safe to call multiple times. */
  async loadFromStore(): Promise<void> {
    if (this.loadedFromStore) return;
    this.loadedFromStore = true;
    try {
      const sb = getSupabaseClient();
      const { data, error } = await sb.from(TABLE).select('topic_key, payload').limit(500);
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as Array<{ topic_key: string; payload: TopicIndexEntry }>) {
        if (row.payload && Array.isArray(row.payload.markets)) {
          this.entries.set(row.topic_key, { ...row.payload, theses: row.payload.theses ?? {} });
        }
      }
      console.log(`[topic-index] Loaded ${this.entries.size} topics from ${TABLE}.`);
    } catch (err) {
      this.persistenceAvailable = false;
      console.warn(
        `[topic-index] Persistence unavailable (run supabase/migrations/20261208_topic_index.sql); using memory only:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  /** Full refresh: market membership for stale curated topics, then thesis prebuild. */
  refresh(opts?: { forceMarkets?: boolean; forceTheses?: boolean }): Promise<void> {
    return this.refreshMarkets({ force: opts?.forceMarkets }).then(() => {
      void this.refreshTheses({ force: opts?.forceTheses }).catch((err) =>
        console.warn('[topic-index] thesis prebuild error:', err),
      );
    });
  }

  refreshMarkets(opts?: { force?: boolean }): Promise<void> {
    if (this.marketRefreshInFlight) return this.marketRefreshInFlight;
    this.marketRefreshInFlight = this.runMarketRefresh(Boolean(opts?.force)).finally(() => {
      this.marketRefreshInFlight = null;
    });
    return this.marketRefreshInFlight;
  }

  refreshTheses(opts?: { force?: boolean }): Promise<void> {
    if (this.thesisRefreshInFlight) return this.thesisRefreshInFlight;
    this.thesisRefreshInFlight = this.runThesisRefresh(Boolean(opts?.force)).finally(() => {
      this.thesisRefreshInFlight = null;
    });
    return this.thesisRefreshInFlight;
  }

  private async runMarketRefresh(force: boolean): Promise<void> {
    const feed = this.warden.topicCatalog.getCachedSnapshot();
    if (!feed || feed.topics.length === 0) return;

    const marketTtl = marketIndexTtlMs();
    const staleTopics = feed.topics.filter((topic) => {
      if (force) return true;
      const prev = this.entries.get(normalizeTopicKey(topic.topic));
      return !prev || prev.markets.length === 0 || !isFresh(prev.marketsBuiltAt, marketTtl);
    });

    const started = Date.now();
    const devnet =
      staleTopics.length > 0
        ? await this.warden.getActiveDevnetMarkets().catch(() => [] as DevnetPmAmmMarket[])
        : [];
    if (staleTopics.length > 0) {
      await this.warden.ensureResolverReputationLoaded().catch(() => undefined);
    }
    const catalog = staleTopics.length > 0 ? this.warden.topicCatalog.getCachedMarkets() : [];
    const concurrency = envInt('TOPIC_INDEX_CONCURRENCY', 3, 1, 8);

    const builtMap = new Map<string, IndexedTopicMarket[] | null>();
    if (staleTopics.length > 0) {
      const built = await mapWithConcurrency(staleTopics, concurrency, (topic) =>
        this.buildTopicMarkets(topic, devnet, catalog).catch((err) => {
          console.warn(`[topic-index] market build failed for "${topic.topic}":`, err);
          return null;
        }),
      );
      staleTopics.forEach((topic, idx) => {
        builtMap.set(normalizeTopicKey(topic.topic), built[idx] ?? null);
      });
    }

    const curatedKeys = new Set<string>();
    const changed: TopicIndexEntry[] = [];
    feed.topics.forEach((topic) => {
      const key = normalizeTopicKey(topic.topic);
      curatedKeys.add(key);
      const prev = this.entries.get(key);
      const markets = builtMap.get(key);
      const entry: TopicIndexEntry = {
        ...(prev ?? this.blankEntry(topic.topic, true)),
        topic: topic.topic,
        category: topic.category,
        summary: topic.summary,
        curated: true,
      };
      let dirty = !prev || !prev.curated;
      if (markets && markets.length > 0) {
        entry.markets = markets;
        entry.marketsBuiltAt = new Date().toISOString();
        dirty = true;
      }
      this.entries.set(key, entry);
      if (dirty) changed.push(entry);
    });

    // Demote topics no longer in the curated feed (keep ad-hoc remembered theses).
    for (const [key, entry] of this.entries) {
      if (entry.curated && !curatedKeys.has(key)) {
        entry.curated = false;
        changed.push(entry);
      }
    }

    this.lastMarketRefreshAt = new Date().toISOString();
    await this.persist(changed);
    if (staleTopics.length > 0) {
      const total = changed.reduce((s, e) => s + (e.curated ? e.markets.length : 0), 0);
      console.log(
        `[topic-index] Indexed ${total} markets across ${staleTopics.length}/${curatedKeys.size} stale topics in ${Date.now() - started}ms.`,
      );
    }
  }

  private async buildTopicMarkets(
    topic: PolymarketTopic,
    devnet: DevnetPmAmmMarket[],
    catalog: GammaMarket[],
  ): Promise<IndexedTopicMarket[]> {
    const candidates = new Map<string, IndexedTopicMarket>();
    const pushCandidate = (m: IndexedTopicMarket) => {
      const k = (m.marketPda ?? m.conditionId).toLowerCase();
      if (!candidates.has(k)) candidates.set(k, m);
    };
    const devnetByPda = new Map(devnet.map((m) => [m.marketPda, m]));
    const fromDevnet = (m: DevnetPmAmmMarket, conditionId?: string | null, sourceType?: MarketSourceType) =>
      pushCandidate({
        conditionId: conditionId || m.marketPda,
        marketSlug: m.marketIdHex,
        question: m.question,
        eventSlug: null,
        sourceType: sourceType ?? 'MIRRORED',
        origin: 'devnet',
        yesPrice: m.yesPrice,
        noPrice: m.noPrice,
        liquidity: Math.round(m.lEff),
        volume24hr: Math.round(m.lEff * 2),
        expiryTs: m.expiryIso,
        marketPda: m.marketPda,
        marketIdHex: m.marketIdHex,
        onchainMarketId: m.onchainMarketId,
        creatorAuthority: m.creatorAuthority,
        relevance: 0.5,
        bloomSide: 'YES',
        sideConfidence: 0,
      });

    // 1. Pools already tagged with this topic (created by Doblo trades or Stan deposits) → shared liquidity.
    const tagged = await getSolMarketsByTopic(topic.topic).catch(() => []);
    for (const row of tagged) {
      const live = row.market_pda ? devnetByPda.get(row.market_pda) : undefined;
      if (live && this.warden.evaluateAuthority(live.creatorAuthority).allowed) {
        fromDevnet(live, row.external_condition_id, row.source_type);
      }
    }

    // 2. Live Devnet pools whose question matches the topic.
    for (const m of devnet) {
      if (!isHumanReadableDevnetMarket(m.question)) continue;
      if (!matchesTopic(topic.topic, m.question)) continue;
      if (!this.warden.evaluateAuthority(m.creatorAuthority).allowed) continue;
      fromDevnet(m);
    }

    // 3. Off-chain catalog (Polymarket events + Kalshi) — topic label + sample event titles as queries.
    const queries = [topic.topic, ...topic.sampleMarkets.slice(0, 3)];
    const catMatches = matchCatalogMarkets(catalog, queries, { minLiquidity: 250, limit: 60 });
    for (const m of catMatches) {
      if (!hasRunway(m.endDate, 6 * 60 * 60 * 1000)) continue;
      pushCandidate({
        conditionId: m.conditionId,
        marketSlug: m.slug,
        question: m.question,
        eventSlug: m.eventSlug || null,
        sourceType: 'MIRRORED',
        origin: m.conditionId.startsWith('kalshi:') ? 'kalshi' : 'polymarket',
        yesPrice: m.yesPrice,
        noPrice: m.noPrice,
        liquidity: Math.round(m.liquidity),
        volume24hr: Math.round(m.volume24hr),
        expiryTs: m.endDate,
        marketPda: null,
        marketIdHex: null,
        onchainMarketId: null,
        creatorAuthority: null,
        relevance: 0.5,
        bloomSide: 'YES',
        sideConfidence: 0,
      });
    }

    const list = Array.from(candidates.values()).slice(0, MAX_CANDIDATES_PER_TOPIC);
    if (list.length === 0) return [];

    // 4. One batched Decisions call per topic: relevance + Bloom polarity for every candidate.
    const questions: Record<
      string,
      | { type: 'score'; instructions: string; criteria: string[] }
      | { type: 'noul'; instructions: string; criteria: { true: string; false: string } }
    > = {};
    list.forEach((_, idx) => {
      questions[`rel_${idx}`] = {
        type: 'score',
        instructions: `How relevant is market [${idx}] to "${topic.topic}"?`,
        criteria: [
          'Unrelated to the topic.',
          'Indirect / second-order link.',
          'Directly about the topic or its primary catalyst.',
        ],
      };
      questions[`bloom_${idx}`] = {
        type: 'noul',
        instructions: `If bullish ("Bloom") on "${topic.topic}", should a trader buy YES on market [${idx}]?`,
        criteria: {
          true: 'Bullish outcome makes YES more likely.',
          false: 'Bullish outcome makes NO more likely (inverse wording).',
        },
      };
    });

    const res = await tryCallDecisions(
      {
        state: {
          topic: topic.topic,
          category: topic.category,
          summary: topic.summary,
          markets: list.map((m, idx) => ({ index: idx, question: m.question })),
        },
        questions,
        timeoutMs: 20_000,
      },
      'topic_index',
    );

    const scored = list.map((m, idx) => {
      if (!res) {
        const direct = matchesTopic(topic.topic, m.question);
        return {
          ...m,
          relevance: direct ? 0.75 : 0.5,
          bloomSide: heuristicBloomSide(m.question),
          sideConfidence: 0.5,
        };
      }
      const rel = res.answers[`rel_${idx}`];
      const bloom = res.answers[`bloom_${idx}`];
      const pYes = bloom?.type === 'noul' ? bloom.pYes : 0.5;
      return {
        ...m,
        relevance: rel?.type === 'score' ? Number(rel.normalizedScore.toFixed(3)) : 0.5,
        bloomSide: (pYes >= 0.5 ? 'YES' : 'NO') as 'YES' | 'NO',
        sideConfidence: Number((bloom?.type === 'noul' ? bloom.confidence : 0.5).toFixed(3)),
      };
    });

    return scored
      .filter((m) => m.relevance >= MIN_RELEVANCE)
      .sort(
        (a, b) =>
          b.relevance - a.relevance ||
          Number(Boolean(b.marketPda)) - Number(Boolean(a.marketPda)) ||
          b.volume24hr - a.volume24hr,
      );
  }

  private async runThesisRefresh(force: boolean): Promise<void> {
    const feed = this.warden.topicCatalog.getCachedSnapshot();
    if (!feed) return;
    const limit = envInt('TOPIC_THESIS_PREBUILD_LIMIT', 12, 0, 200);
    if (limit === 0) return;

    // Top buttons first, then the rest of the curated list by score.
    const ordered: PolymarketTopic[] = [];
    const seen = new Set<string>();
    for (const t of [...feed.topTopics, ...feed.topics]) {
      const k = normalizeTopicKey(t.topic);
      if (seen.has(k)) continue;
      seen.add(k);
      ordered.push(t);
    }

    const jobs: Array<{ topic: string; stance: ThesisStance }> = [];
    for (const t of ordered.slice(0, limit)) {
      for (const stance of ['bloom', 'doom'] as const) {
        if (!force && this.getReadyThesis(t.topic, stance)) continue;
        jobs.push({ topic: t.topic, stance });
      }
    }
    if (jobs.length === 0) return;

    const started = Date.now();
    let ok = 0;
    await mapWithConcurrency(jobs, envInt('TOPIC_THESIS_CONCURRENCY', 2, 1, 6), async (job) => {
      try {
        const drafted = await runDraftPipeline({
          warden: this.warden,
          entryMode: 'quick',
          topic: job.topic,
          stance: job.stance,
          userAddress: this.warden.getWardenPubkey(),
          isPublic: false,
          persistOpenThesis: false,
          bypassTopicCache: true,
          offlineCatalogOnly: true,
          extraCatalogMarkets: this.getCatalogMarkets(job.topic),
        });
        ok++;
        this.rememberThesis({
          topic: job.topic,
          stance: job.stance,
          causalNarrative: drafted.causalNarrative,
          counterTake: drafted.counterTake,
          verdict: drafted.verdict,
          summary: drafted.summary,
          legs: drafted.legs,
        });
      } catch (err) {
        console.warn(
          `[topic-index] thesis prebuild failed (${job.topic}/${job.stance}):`,
          err instanceof Error ? err.message : err,
        );
      }
    });
    this.lastThesisRefreshAt = new Date().toISOString();
    console.log(`[topic-index] Prebuilt ${ok}/${jobs.length} topic theses in ${Math.round((Date.now() - started) / 1000)}s.`);
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private blankEntry(topic: string, curated: boolean): TopicIndexEntry {
    return {
      key: normalizeTopicKey(topic),
      topic: topic.trim(),
      category: null,
      summary: null,
      curated,
      markets: [],
      marketsBuiltAt: null,
      theses: {},
    };
  }

  private devnetByPda(): Map<string, DevnetPmAmmMarket> {
    return new Map(this.warden.getCachedDevnetMarkets().map((m) => [m.marketPda, m]));
  }

  private catalogByCondition(): Map<string, GammaMarket> {
    return new Map(
      this.warden.topicCatalog.getCachedMarkets().map((m) => [m.conditionId.toLowerCase(), m]),
    );
  }

  private async persist(entries: TopicIndexEntry[]): Promise<void> {
    if (!this.persistenceAvailable || entries.length === 0) return;
    try {
      const sb = getSupabaseClient();
      const nowIso = new Date().toISOString();
      const { error } = await sb.from(TABLE).upsert(
        entries.map((e) => ({
          topic_key: e.key,
          topic: e.topic,
          category: e.category,
          curated: e.curated,
          market_count: e.markets.length,
          payload: e,
          updated_at: nowIso,
        })),
        { onConflict: 'topic_key' },
      );
      if (error) throw new Error(error.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/does not exist|schema cache/i.test(msg)) this.persistenceAvailable = false;
      console.warn('[topic-index] persist failed; continuing in memory:', msg);
    }
  }
}
