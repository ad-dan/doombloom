import type {
  MarketSourceType,
  ResolverReputationRecord,
  ResolverTrustSummary,
  ScoutMarketPick,
  ThesisEntryMode,
  ThesisStance,
} from '@doomorbloom/shared';
import { z } from 'zod';
import { callStructuredJson, getLlmModel, getLlmReasoningEffort } from '../lib/llm.js';
import type { DevnetPmAmmMarket } from '../lib/pm-amm.js';
import { evaluateAuthorityTrust } from '../lib/resolver-reputation.js';
import { searchJupiterPredictMarkets, type JupiterPredictNormalizedMarket } from '../lib/jupiter-predict.js';
import { searchKalshiMarkets, type KalshiNormalizedMarket } from '../lib/kalshi.js';
import {
  searchPolymarketMarketsBatch,
  type GammaMarket,
} from '../lib/polymarket.js';
import {
  generatePythThresholdCandidates,
  type PythThresholdCandidate,
} from '../lib/price-oracle.js';
import { appendAgentLog } from '../lib/supabase.js';

const ThesisExpansionSchema = z.object({
  topicLabel: z.string().min(2).max(80),
  inferredStance: z.enum(['doom', 'bloom']),
  causalNarrative: z.string().min(10).max(500),
  searchQueries: z.array(z.string().min(2).max(60)).min(1).max(7),
});

const ScoutPickSchema = z.object({
  conditionId: z.string().min(1),
  side: z.enum(['YES', 'NO']),
  weightBps: z.number().finite().positive(),
  exposureType: z.enum(['direct', 'second_order']).optional().default('direct'),
  rationale: z.string().min(3),
});

const ScoutResponseSchema = z.object({
  picks: z.array(ScoutPickSchema).min(1).max(4),
});

/**
 * Normalizes positive numeric weights into integer basis points summing to exactly 10_000.
 */
export function normalizeWeightsTo10000(rawWeights: number[]): number[] {
  if (rawWeights.length === 0) return [];
  const safe = rawWeights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  const total = safe.reduce((acc, w) => acc + w, 0);
  const scaled = safe.map((w) => Math.max(100, Math.floor((w / total) * 10_000)));
  const diff = 10_000 - scaled.reduce((acc, w) => acc + w, 0);
  scaled[0] += diff;
  return scaled;
}

const NEGATIVE_OUTCOME_KEYWORDS = [
  'leave',
  'out ',
  'out?',
  'resign',
  'impeach',
  'recession',
  'crash',
  'default',
  'bankrupt',
  'ban ',
  'below',
  'drop',
  'lose',
  'fail',
  'arrest',
  'indict',
  'fire',
  'remove',
  'cut ',
  '<=',
  '< ',
];

export function isHumanReadableDevnetMarket(question: string): boolean {
  const q = question.trim();
  if (q.length < 12 || !q.includes(' ')) return false;
  if (q.includes('|') || /@\d{8,}/.test(q)) return false;
  if (/^[a-z0-9-]+$/i.test(q)) return false;
  if (/\b\d{5,}>\d{3,}\b/.test(q)) return false;
  return true;
}

interface UnifiedCandidateMarket {
  conditionId: string;
  marketSlug: string;
  question: string;
  yesPrice: number;
  noPrice: number;
  liquidity: number;
  volume24hr: number;
  sourceType: MarketSourceType;
  marketIdHex?: string;
  onchainMarketId?: number | null;
  marketPda?: string | null;
  yesMint?: string | null;
  noMint?: string | null;
  creatorAuthority?: string | null;
  resolverTrust?: ResolverTrustSummary | null;
  pythFeedId?: string | null;
  targetPrice?: number | null;
  expiryTs?: string | null;
  retrievalSource: string;
  eventSlug?: string;
  description?: string;
}

function scoreDevnetRelevance(
  question: string,
  queries: string[],
  lEff: number,
  trustScore = 50,
): number {
  const qLower = question.toLowerCase();
  let keywordScore = 0;
  for (let i = 0; i < queries.length; i++) {
    const terms = queries[i]
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    let hits = 0;
    for (const term of terms) {
      if (qLower.includes(term)) hits++;
    }
    if (hits > 0) {
      keywordScore += (i === 0 ? 30 : 18) * hits;
    }
  }
  const readableBonus = isHumanReadableDevnetMarket(question) ? 15 : -20;
  const liquidityScore = Math.log10(Math.max(1, lEff) + 1) * 4;
  const trustBonus = trustScore * 0.45;
  return keywordScore + readableBonus + liquidityScore + trustBonus;
}

function dedupeReadableDevnetCandidates(
  devnetMarkets: DevnetPmAmmMarket[],
  queries: string[],
  opts?: {
    limit?: number;
    wardenAuthority?: string;
    resolverReputations?: Map<string, ResolverReputationRecord>;
  },
): { selected: UnifiedCandidateMarket[]; filteredUntrustedCount: number } {
  const limit = opts?.limit ?? 34;
  let filteredUntrustedCount = 0;
  const trustedWithMeta: Array<{
    market: DevnetPmAmmMarket;
    score: number;
    resolverTrust: ResolverTrustSummary | null;
  }> = [];

  for (const m of devnetMarkets) {
    if (!isHumanReadableDevnetMarket(m.question)) continue;

    let resolverTrust: ResolverTrustSummary | null = null;
    if (opts?.wardenAuthority) {
      const check = evaluateAuthorityTrust({
        authority: m.creatorAuthority,
        reputation: opts.resolverReputations?.get(m.creatorAuthority) ?? null,
        wardenAuthority: opts.wardenAuthority,
      });
      if (!check.allowed) {
        filteredUntrustedCount += 1;
        continue;
      }
      resolverTrust = check.summary;
    }

    trustedWithMeta.push({
      market: m,
      score: scoreDevnetRelevance(m.question, queries, m.lEff, resolverTrust?.trustScore ?? 50),
      resolverTrust,
    });
  }

  trustedWithMeta.sort((a, b) => b.score - a.score);

  const selected: UnifiedCandidateMarket[] = [];
  const seenQuestions = new Set<string>();
  for (const item of trustedWithMeta) {
    const normQ = item.market.question.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seenQuestions.has(normQ)) continue;
    seenQuestions.add(normQ);

    selected.push({
      conditionId: item.market.marketPda,
      marketSlug: item.market.marketIdHex,
      question: item.market.question,
      yesPrice: item.market.yesPrice,
      noPrice: item.market.noPrice,
      liquidity: Math.round(item.market.lEff),
      volume24hr: Math.round(item.market.lEff * 2),
      sourceType: 'MIRRORED',
      marketIdHex: item.market.marketIdHex,
      onchainMarketId: item.market.onchainMarketId,
      marketPda: item.market.marketPda,
      yesMint: item.market.yesMint,
      noMint: item.market.noMint,
      creatorAuthority: item.market.creatorAuthority,
      resolverTrust: item.resolverTrust,
      expiryTs: item.market.expiryIso,
      retrievalSource: item.score > 45 ? 'devnet_pm_amm_match' : 'devnet_pm_amm_liquid',
    });
    if (selected.length >= limit) break;
  }
  return { selected, filteredUntrustedCount };
}

function fromGammaMarket(m: GammaMarket): UnifiedCandidateMarket {
  return {
    conditionId: m.conditionId,
    marketSlug: m.slug,
    question: m.question,
    yesPrice: m.yesPrice,
    noPrice: m.noPrice,
    liquidity: m.liquidity,
    volume24hr: m.volume24hr,
    sourceType: 'MIRRORED',
    expiryTs: m.endDate,
    retrievalSource: m.retrievalSource ?? 'gamma',
    eventSlug: m.eventSlug,
    description: m.description,
  };
}

function fromKalshiMarket(m: KalshiNormalizedMarket): UnifiedCandidateMarket {
  return {
    conditionId: m.conditionId,
    marketSlug: m.slug,
    question: m.question,
    yesPrice: m.yesPrice,
    noPrice: m.noPrice,
    liquidity: Math.round(m.liquidity),
    volume24hr: Math.round(m.volume24hr),
    sourceType: 'MIRRORED',
    expiryTs: m.endDate,
    retrievalSource: 'kalshi',
    eventSlug: m.eventTicker,
    description: m.eventTitle,
  };
}

function fromJupiterPredictMarket(m: JupiterPredictNormalizedMarket): UnifiedCandidateMarket {
  return {
    conditionId: m.conditionId,
    marketSlug: m.slug,
    question: m.question,
    yesPrice: m.yesPrice,
    noPrice: m.noPrice,
    liquidity: Math.round(m.liquidity),
    volume24hr: Math.round(m.volume24hr),
    sourceType: 'MIRRORED',
    expiryTs: m.endDate,
    retrievalSource: `jupiter_${m.provider}`,
    description: m.eventTitle,
  };
}

function fromPythCandidate(m: PythThresholdCandidate): UnifiedCandidateMarket {
  return {
    conditionId: m.conditionId,
    marketSlug: m.marketSlug,
    question: m.question,
    yesPrice: m.yesPrice,
    noPrice: m.noPrice,
    liquidity: 500,
    volume24hr: 1_000,
    sourceType: 'CUSTOM_PYTH',
    pythFeedId: m.pythFeedId,
    targetPrice: m.targetPrice,
    expiryTs: m.expiryTs,
    retrievalSource: `pyth_${m.oracleSource}`,
  };
}

function heuristicFallbackPicks(
  candidates: UnifiedCandidateMarket[],
  topic: string,
  stance: ThesisStance,
): ScoutMarketPick[] {
  const pool = candidates.slice(0, 3);
  const weights = normalizeWeightsTo10000(pool.map(() => 1));

  return pool.map((m, idx) => {
    const qLower = m.question.toLowerCase();
    const isNegativeQuestion = NEGATIVE_OUTCOME_KEYWORDS.some((kw) => qLower.includes(kw));
    const side: 'YES' | 'NO' =
      stance === 'doom'
        ? isNegativeQuestion
          ? 'YES'
          : 'NO'
        : isNegativeQuestion
          ? 'NO'
          : 'YES';
    const entryPrice = side === 'YES' ? m.yesPrice : m.noPrice;
    return {
      conditionId: m.conditionId,
      marketSlug: m.marketSlug,
      question: m.question,
      side,
      entryPrice,
      weightBps: weights[idx],
      rationale: `Fallback ${stance.toUpperCase()} expression for "${topic}" on Predict pm-AMM pool.`,
      liquidity: m.liquidity,
      volume24hr: m.volume24hr,
      exposureType: idx === 0 ? 'direct' : 'second_order',
      sourceType: m.sourceType,
      marketIdHex: m.marketIdHex,
      onchainMarketId: m.onchainMarketId ?? null,
      marketPda: m.marketPda ?? null,
      yesMint: m.yesMint ?? null,
      noMint: m.noMint ?? null,
      creatorAuthority: m.creatorAuthority ?? null,
      resolverTrust: m.resolverTrust ?? null,
      pythFeedId: m.pythFeedId ?? null,
      targetPrice: m.targetPrice ?? null,
      expiryTs: m.expiryTs ?? null,
    };
  });
}

async function expandThesisInput(params: {
  entryMode: ThesisEntryMode;
  topic?: string;
  stance?: ThesisStance;
  rawText?: string;
  model: string;
}): Promise<{
  topic: string;
  stance: ThesisStance;
  causalNarrative: string;
  searchQueries: string[];
}> {
  const rawInput = (params.rawText?.trim() || params.topic?.trim() || 'Solana crypto macro').slice(0, 500);
  const fallbackStance: ThesisStance =
    params.stance ??
    (/\b(crash|doom|bear|drop|dump|miss|fail|recession|hawkish|cut|down)\b/i.test(rawInput)
      ? 'doom'
      : 'bloom');
  const fallbackTopic = (params.topic?.trim() || rawInput.split(/[.!?,\n]/)[0].slice(0, 48)).trim();
  const defaultNarrative = `${
    fallbackStance === 'doom' ? 'Bearish' : 'Bullish'
  } directional thesis on "${fallbackTopic}" expressed across active Predict pm-AMM prediction markets.`;

  try {
    const result = await callStructuredJson({
      model: params.model,
      reasoningEffort: 'low',
      maxTokens: 2_048,
      timeoutMs: 25_000,
      systemPrompt: `You are Bloomer (scout), decomposing a user's conviction or tweet take into prediction-market search queries.
Given "entryMode" ("tweet" or "quick"), optional "rawText", optional "topic", and optional "stance":
1. Set "topicLabel" to a crisp 2-5 word headline for the conviction (keep caller "topic" if provided).
2. Set "inferredStance" to "doom" (bearish / adverse / downside / risk-off) or "bloom" (bullish / upside / risk-on / success). Keep caller "stance" if provided.
3. Write "causalNarrative" (1-2 sharp sentences) describing how this thesis transmits across crypto, macro/Fed, tech/AI, equities, or geopolitics.
4. Output 4 to 7 concise search terms ("searchQueries", 1-3 words each) spanning direct assets/entities and correlated macro/second-order drivers (e.g. "BTC", "SOL", "Fed", "Gold", "ETH", "AI", "rates").
Return JSON: { "topicLabel": string, "inferredStance": "doom" | "bloom", "causalNarrative": string, "searchQueries": string[] }.`,
      userPrompt: JSON.stringify({
        entryMode: params.entryMode,
        topic: params.topic ?? null,
        stance: params.stance ?? null,
        rawText: params.rawText ?? null,
      }),
      schema: ThesisExpansionSchema,
    });

    const dedupedQueries: string[] = [];
    const seen = new Set<string>();
    const seedTopic = (params.topic?.trim() || result.topicLabel).trim();
    for (const candidate of [seedTopic, ...result.searchQueries]) {
      const clean = candidate.trim();
      if (clean.length < 2) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      dedupedQueries.push(clean);
      if (dedupedQueries.length >= 7) break;
    }

    return {
      topic: params.topic?.trim() || result.topicLabel.trim(),
      stance: params.stance ?? result.inferredStance,
      causalNarrative: result.causalNarrative.trim(),
      searchQueries: dedupedQueries.length > 0 ? dedupedQueries : [fallbackTopic],
    };
  } catch (err) {
    console.warn('Bloomer query expansion failed, using deterministic topic expansion:', err);
    return {
      topic: fallbackTopic,
      stance: fallbackStance,
      causalNarrative: defaultNarrative,
      searchQueries: [fallbackTopic, 'BTC', 'SOL', 'Fed', 'Gold'],
    };
  }
}

export interface RunScoutInput {
  thesisId?: string | null;
  entryMode?: ThesisEntryMode;
  topic?: string;
  stance?: ThesisStance;
  rawText?: string;
  devnetMarkets?: DevnetPmAmmMarket[];
  catalogMarkets?: GammaMarket[];
  allowCustomMarkets?: boolean;
  wardenAuthority?: string;
  resolverReputations?: Map<string, ResolverReputationRecord>;
}

export interface RunScoutOutput {
  topic: string;
  stance: ThesisStance;
  picks: ScoutMarketPick[];
  causalNarrative: string;
  expandedQueries: string[];
  usedFallbackMarkets: boolean;
  usedFallbackLlm: boolean;
  candidatesByCondition: Map<
    string,
    {
      conditionId: string;
      marketSlug: string;
      question: string;
      yesPrice: number;
      noPrice: number;
      liquidity: number;
      volume24hr: number;
      sourceType: MarketSourceType;
      marketPda?: string | null;
      expiryTs?: string | null;
    }
  >;
}

/**
 * Bloomer (`scout`):
 * Supports both Tweet Thesis & Quick Conviction inputs. Prioritizes real active funded
 * Predict Devnet pm-AMM pools (and optionally supplements with Gamma context if needed)
 * to construct a 2–3 leg coherent conviction basket.
 */
export async function runScout(input: RunScoutInput): Promise<RunScoutOutput> {
  const entryMode: ThesisEntryMode = input.entryMode ?? (input.rawText ? 'tweet' : 'quick');
  const llmModel = getLlmModel();
  const reasoningEffort = getLlmReasoningEffort(llmModel);

  const expansion = await expandThesisInput({
    entryMode,
    topic: input.topic,
    stance: input.stance,
    rawText: input.rawText,
    model: llmModel,
  });

  // 1. Prioritize funded live Predict Devnet pm-AMM pools (filtered by resolver trust policy)
  const devnetFilterResult =
    input.devnetMarkets && input.devnetMarkets.length > 0
      ? dedupeReadableDevnetCandidates(input.devnetMarkets, expansion.searchQueries, {
          limit: 34,
          wardenAuthority: input.wardenAuthority,
          resolverReputations: input.resolverReputations,
        })
      : { selected: [], filteredUntrustedCount: 0 };
  const devnetPool = devnetFilterResult.selected;

  let usedFallbackMarkets = false;
  let candidates: UnifiedCandidateMarket[] = [...devnetPool];

  // 2. If few Devnet candidates matched OR custom market creation is enabled, fetch Gamma, Kalshi, Jupiter (if keyed), & Pyth price-threshold candidates
  let kalshiCount = 0;
  let jupiterCount = 0;
  let pythCount = 0;
  if (candidates.length < 6 || input.allowCustomMarkets) {
    const [gammaRes, kalshiRes, jupiterRes, pythRes] = await Promise.all([
      searchPolymarketMarketsBatch(expansion.searchQueries, {
        minLiquidity: 500,
        limit: 24,
        catalogMarkets: input.catalogMarkets,
      }).catch(() => ({ markets: [] as GammaMarket[], usedFallback: true })),
      searchKalshiMarkets(expansion.searchQueries, {
        limit: 10,
        minLiquidity: 25,
      }).catch(() => [] as KalshiNormalizedMarket[]),
      searchJupiterPredictMarkets(expansion.searchQueries, { limit: 8 }).catch(
        () => [] as JupiterPredictNormalizedMarket[],
      ),
      input.allowCustomMarkets
        ? generatePythThresholdCandidates(expansion.searchQueries, expansion.stance).catch(
            () => [] as PythThresholdCandidate[],
          )
        : Promise.resolve([] as PythThresholdCandidate[]),
    ]);
    usedFallbackMarkets = gammaRes.usedFallback;

    const existingConds = new Set(candidates.map((c) => c.conditionId.toLowerCase()));
    const pushUnique = (item: UnifiedCandidateMarket): boolean => {
      const key = item.conditionId.toLowerCase();
      if (existingConds.has(key)) return false;
      candidates.push(item);
      existingConds.add(key);
      return true;
    };

    for (const gm of gammaRes.markets.slice(0, 10)) {
      pushUnique(fromGammaMarket(gm));
    }
    for (const km of kalshiRes.slice(0, 6)) {
      if (pushUnique(fromKalshiMarket(km))) kalshiCount++;
    }
    for (const jm of jupiterRes.slice(0, 5)) {
      if (pushUnique(fromJupiterPredictMarket(jm))) jupiterCount++;
    }
    for (const pm of pythRes.slice(0, 3)) {
      if (pushUnique(fromPythCandidate(pm))) pythCount++;
    }
  }

  await appendAgentLog({
    thesisId: input.thesisId,
    agentRole: 'scout',
    eventType: 'gamma_scan',
    message: `Bloomer analyzed ${entryMode} thesis "${expansion.topic}" (${expansion.stance.toUpperCase()}) with queries [${expansion.searchQueries.join(
      ', ',
    )}] -> shortlisted ${devnetPool.length} trusted Devnet pm-AMM pools (${devnetFilterResult.filteredUntrustedCount} untrusted filtered) + ${kalshiCount} Kalshi + ${pythCount} Pyth (${candidates.length} total).`,
    metadata: {
      entryMode,
      topic: expansion.topic,
      stance: expansion.stance,
      causalNarrative: expansion.causalNarrative,
      expandedQueries: expansion.searchQueries,
      devnetPoolCount: devnetPool.length,
      filteredUntrustedCount: devnetFilterResult.filteredUntrustedCount,
      kalshiCount,
      jupiterCount,
      pythCount,
      totalCandidates: candidates.length,
      sampleQuestions: candidates.slice(0, 6).map((c) => c.question),
    },
  });

  if (candidates.length === 0) {
    throw new Error(`No active prediction markets available for "${expansion.topic}".`);
  }

  const candidateMap = new Map(candidates.map((c) => [c.conditionId.toLowerCase(), c]));
  let picks: ScoutMarketPick[] = [];
  let usedFallbackLlm = false;

  try {
    const llmResult = await callStructuredJson({
      model: llmModel,
      reasoningEffort,
      systemPrompt: `You are Bloomer (scout), an expert prediction-market strategist building baskets on Solana Predict pm-AMM.
Given the user's thesis ("topic", "stance", optional "rawText", "causalNarrative"), pick 2 to 3 distinct liquid markets from "candidates" (never more than 3 unless essential; never pick duplicate or nearly identical questions).

Selection & polarity rules:
1. Prefer candidates that have "hasLiveDevnetLiquidity": true whenever relevant, because users can swap them immediately in 1 click on Devnet!
2. Pair DIRECT exposure (if available) with coherent SECOND-ORDER macro/cross-asset plays matching "causalNarrative".
3. Verify polarity carefully! If a question asks "BTC < $38,000" and stance is "doom" on crypto, that's YES; if a question asks "BTC above $62,000" and stance is "doom", that's NO.
4. Copy each chosen "conditionId" verbatim from "candidates", assign positive integer "weightBps" summing to 10000, set "exposureType" ("direct" | "second_order"), and write a crisp 1-sentence "rationale".
Return JSON: { "picks": [ { "conditionId": string, "side": "YES" | "NO", "weightBps": number, "exposureType": "direct" | "second_order", "rationale": string } ] }.`,
      userPrompt: JSON.stringify({
        entryMode,
        rawText: input.rawText ?? null,
        topic: expansion.topic,
        stance: expansion.stance,
        causalNarrative: expansion.causalNarrative,
        candidates: candidates.map((c) => ({
          conditionId: c.conditionId,
          question: c.question,
          yesPrice: Number(c.yesPrice.toFixed(4)),
          noPrice: Number(c.noPrice.toFixed(4)),
          liquidity: c.liquidity,
          hasLiveDevnetLiquidity: Boolean(c.marketPda),
          expiryTs: c.expiryTs ?? undefined,
          retrievalSource: c.retrievalSource,
        })),
      }),
      schema: ScoutResponseSchema,
    });

    const deduped = new Map<string, (typeof llmResult.picks)[number]>();
    for (const p of llmResult.picks) {
      const key = p.conditionId.toLowerCase();
      if (candidateMap.has(key) && !deduped.has(key)) {
        deduped.set(key, p);
      }
    }

    const valid = Array.from(deduped.values()).slice(0, 3);
    if (valid.length === 0) {
      throw new Error('LLM returned 0 valid conditionIds from candidates');
    }

    const weights = normalizeWeightsTo10000(valid.map((v) => v.weightBps));
    picks = valid.map((v, idx) => {
      const c = candidateMap.get(v.conditionId.toLowerCase())!;
      return {
        conditionId: c.conditionId,
        marketSlug: c.marketSlug,
        question: c.question,
        side: v.side,
        entryPrice: v.side === 'YES' ? c.yesPrice : c.noPrice,
        weightBps: weights[idx],
        rationale: v.rationale.trim(),
        liquidity: c.liquidity,
        volume24hr: c.volume24hr,
        exposureType: v.exposureType ?? 'direct',
        sourceType: c.sourceType,
        marketIdHex: c.marketIdHex,
        onchainMarketId: c.onchainMarketId ?? null,
        marketPda: c.marketPda ?? null,
        yesMint: c.yesMint ?? null,
        noMint: c.noMint ?? null,
        creatorAuthority: c.creatorAuthority ?? null,
        resolverTrust: c.resolverTrust ?? null,
        pythFeedId: c.pythFeedId ?? null,
        targetPrice: c.targetPrice ?? null,
        expiryTs: c.expiryTs ?? null,
      };
    });
  } catch (err) {
    usedFallbackLlm = true;
    console.warn('Bloomer LLM mapping failed, using deterministic polarity fallback:', err);
    picks = heuristicFallbackPicks(candidates, expansion.topic, expansion.stance);
  }

  await appendAgentLog({
    thesisId: input.thesisId,
    agentRole: 'scout',
    eventType: 'llm_mapping',
    message: `Bloomer built ${picks.length}-leg ${expansion.stance.toUpperCase()} basket for "${expansion.topic}"${
      usedFallbackLlm ? ' (fallback)' : ''
    }.`,
    metadata: {
      entryMode,
      topic: expansion.topic,
      stance: expansion.stance,
      causalNarrative: expansion.causalNarrative,
      usedFallbackLlm,
      picks: picks.map((p) => ({
        question: p.question,
        marketPda: p.marketPda ?? null,
        side: p.side,
        entryPrice: p.entryPrice,
        weightBps: p.weightBps,
      })),
    },
  });

  const candidatesByCondition = new Map<string, RunScoutOutput['candidatesByCondition'] extends Map<string, infer V> ? V : never>();
  for (const [k, v] of candidateMap.entries()) {
    candidatesByCondition.set(k, {
      conditionId: v.conditionId,
      marketSlug: v.marketSlug,
      question: v.question,
      yesPrice: v.yesPrice,
      noPrice: v.noPrice,
      liquidity: v.liquidity,
      volume24hr: v.volume24hr,
      sourceType: v.sourceType,
      marketPda: v.marketPda ?? null,
      expiryTs: v.expiryTs ?? null,
    });
  }

  return {
    topic: expansion.topic,
    stance: expansion.stance,
    picks,
    causalNarrative: expansion.causalNarrative,
    expandedQueries: expansion.searchQueries,
    usedFallbackMarkets,
    usedFallbackLlm,
    candidatesByCondition,
  };
}
