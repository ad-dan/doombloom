import type {
  MarketSourceType,
  ResolverReputationRecord,
  ResolverTrustSummary,
  ScoutMarketPick,
  ThesisEntryMode,
  ThesisStance,
} from '@doomorbloom/shared';
import { z } from 'zod';
import { tryCallDecisions } from '../lib/decisions.js';
import { callStructuredJson, getLlmModel, getLlmReasoningEffort } from '../lib/llm.js';
import type { DevnetPmAmmMarket } from '../lib/pm-amm.js';
import { evaluateAuthorityTrust } from '../lib/resolver-reputation.js';
import { searchJupiterPredictMarkets, type JupiterPredictNormalizedMarket } from '../lib/jupiter-predict.js';
import { searchKalshiMarkets, type KalshiNormalizedMarket } from '../lib/kalshi.js';
import {
  matchCatalogMarkets,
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
  causalNarrative: z.string().min(10).max(500).optional(),
  counterTake: z.string().min(8).max(320).optional(),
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

function escapeQueryRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scoreDevnetRelevance(
  question: string,
  queries: string[],
  lEff: number,
  trustScore = 50,
): { score: number; keywordHits: number } {
  const qLower = question.toLowerCase();
  let keywordScore = 0;
  let keywordHits = 0;
  for (let i = 0; i < queries.length; i++) {
    const terms = queries[i]
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
    let hits = 0;
    for (const term of terms) {
      if (term.length <= 3) {
        if (new RegExp(`\\b${escapeQueryRegex(term)}\\b`, 'i').test(qLower)) hits++;
      } else if (qLower.includes(term)) {
        hits++;
      }
    }
    if (hits > 0) {
      keywordHits += hits;
      keywordScore += (i === 0 ? 30 : 18) * hits;
    }
  }
  const readableBonus = isHumanReadableDevnetMarket(question) ? 15 : -20;
  const liquidityScore = Math.log10(Math.max(1, lEff) + 1) * 4;
  const trustBonus = trustScore * 0.45;
  return {
    score: keywordScore + readableBonus + liquidityScore + trustBonus,
    keywordHits,
  };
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
    keywordHits: number;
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

    const scored = scoreDevnetRelevance(m.question, queries, m.lEff, resolverTrust?.trustScore ?? 50);
    trustedWithMeta.push({
      market: m,
      score: scored.score,
      keywordHits: scored.keywordHits,
      resolverTrust,
    });
  }

  trustedWithMeta.sort((a, b) => b.keywordHits - a.keywordHits || b.score - a.score);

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
      retrievalSource: item.keywordHits > 0 ? 'devnet_pm_amm_match' : 'devnet_pm_amm_liquid',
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

interface CandidateDecisionScore {
  relevance: number;
  yesProb: number;
  suggestedSide: 'YES' | 'NO';
  sideConfidence: number;
}

const MAX_DECISION_CANDIDATES = 28;
const DEEPSEEK_SHORTLIST_LIMIT = 12;

async function scoreCandidatesWithDecisions(params: {
  candidates: UnifiedCandidateMarket[];
  topic: string;
  stance: ThesisStance;
  rawText?: string;
  causalNarrative: string;
}): Promise<{
  scores: Map<string, CandidateDecisionScore>;
  model: string;
  latencyMs: number;
} | null> {
  const slice = params.candidates.slice(0, MAX_DECISION_CANDIDATES);
  if (slice.length === 0) return null;

  const questions: Record<
    string,
    | { type: 'score'; instructions: string; criteria: string[] }
    | { type: 'noul'; instructions: string; criteria: { true: string; false: string } }
  > = {};

  slice.forEach((_, idx) => {
    questions[`rel_${idx}`] = {
      type: 'score',
      instructions: `How relevant is candidate [${idx}] to the user's thesis?`,
      criteria: [
        'Unrelated to the thesis topic and causal drivers.',
        'Indirect or second-order macro/cross-asset link.',
        'Strong direct or primary causal match.',
      ],
    };
    questions[`yes_${idx}`] = {
      type: 'noul',
      instructions: `Assuming the thesis is true, should a trader buy YES (rather than NO) on candidate [${idx}]?`,
      criteria: {
        true: 'Thesis makes YES more likely (including bearish thesis on "<", "below", "crash", or "cut").',
        false: 'Thesis makes NO more likely (inverse wording or bearish thesis on upside YES).',
      },
    };
  });

  const res = await tryCallDecisions(
    {
      state: {
        topic: params.topic,
        stance: params.stance,
        rawText: params.rawText ?? null,
        causalNarrative: params.causalNarrative,
        candidates: slice.map((c, idx) => ({
          index: idx,
          question: c.question,
          yesPrice: Number(c.yesPrice.toFixed(4)),
          noPrice: Number(c.noPrice.toFixed(4)),
          hasLiveDevnetLiquidity: Boolean(c.marketPda),
        })),
      },
      questions,
    },
    'scout_candidates',
  );
  if (!res) return null;

  const scores = new Map<string, CandidateDecisionScore>();
  slice.forEach((c, idx) => {
    const rel = res.answers[`rel_${idx}`];
    const yes = res.answers[`yes_${idx}`];
    const relevance = rel?.type === 'score' ? rel.normalizedScore : 0.5;
    const yesProb = yes?.type === 'noul' ? yes.pYes : 0.5;
    const sideConfidence = yes?.type === 'noul' ? yes.confidence : 0.5;
    scores.set(c.conditionId.toLowerCase(), {
      relevance,
      yesProb,
      suggestedSide: yesProb >= 0.5 ? 'YES' : 'NO',
      sideConfidence,
    });
  });

  return { scores, model: res.model, latencyMs: res.latencyMs };
}

function heuristicFallbackPicks(
  candidates: UnifiedCandidateMarket[],
  topic: string,
  stance: ThesisStance,
  decisionScores?: Map<string, CandidateDecisionScore>,
): ScoutMarketPick[] {
  const pool = candidates.slice(0, 3);
  const weights = normalizeWeightsTo10000(pool.map(() => 1));

  return pool.map((m, idx) => {
    const dec = decisionScores?.get(m.conditionId.toLowerCase());
    const qLower = m.question.toLowerCase();
    const isNegativeQuestion = NEGATIVE_OUTCOME_KEYWORDS.some((kw) => qLower.includes(kw));
    const heuristicSide: 'YES' | 'NO' =
      stance === 'doom'
        ? isNegativeQuestion
          ? 'YES'
          : 'NO'
        : isNegativeQuestion
          ? 'NO'
          : 'YES';
    const side: 'YES' | 'NO' =
      dec && dec.sideConfidence >= 0.58 ? dec.suggestedSide : heuristicSide;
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
  const regexFallbackStance: ThesisStance =
    /\b(crash|doom|bear|drop|dump|miss|fail|recession|hawkish|cut|down)\b/i.test(rawInput)
      ? 'doom'
      : 'bloom';

  // Use System-1 decision model (perplexity/pplx-decider-v1.3:free) to classify tweet/topic stance when caller omits it
  let decidedStance: ThesisStance | undefined = params.stance;
  let decisionFallbackStance: ThesisStance | undefined;
  if (!decidedStance) {
    const stanceDecision = await tryCallDecisions(
      {
        state: {
          entryMode: params.entryMode,
          topic: params.topic ?? null,
          rawText: params.rawText ?? null,
        },
        questions: {
          is_bearish_doom: {
            type: 'noul',
            instructions:
              'Is this input expressing a bearish, pessimistic, downside, or risk-off thesis ("doom") rather than a bullish, optimistic, upside, or risk-on thesis ("bloom")?',
            criteria: {
              true: 'Bearish, crash, recession, miss, fail, hawkish drag, downside, or risk-off conviction ("doom").',
              false: 'Bullish, rally, beat, adoption, approval, upside, or risk-on conviction ("bloom").',
            },
          },
        },
      },
      'scout_stance',
    );
    const ans = stanceDecision?.answers.is_bearish_doom;
    if (ans?.type === 'noul') {
      const predicted: ThesisStance = ans.pYes >= 0.5 ? 'doom' : 'bloom';
      decisionFallbackStance = predicted;
      if (ans.confidence >= 0.72) {
        decidedStance = predicted;
      }
    }
  }

  const fallbackStance: ThesisStance =
    decidedStance ?? decisionFallbackStance ?? regexFallbackStance;
  const fallbackTopic = (params.topic?.trim() || rawInput.split(/[.!?,\n]/)[0].slice(0, 48)).trim();
  const defaultNarrative = `${
    fallbackStance === 'doom' ? 'Bearish' : 'Bullish'
  } directional thesis on "${fallbackTopic}" expressed across active Predict pm-AMM prediction markets.`;

  // Quick-conviction mode already has an explicit topic + stance: skip the extra expansion LLM call
  if (params.entryMode === 'quick' && !params.rawText?.trim() && params.topic?.trim() && decidedStance) {
    return {
      topic: params.topic.trim(),
      stance: decidedStance,
      causalNarrative: defaultNarrative,
      searchQueries: [params.topic.trim()],
    };
  }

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
        stance: decidedStance ?? null,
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
      stance: decidedStance ?? result.inferredStance,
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
  allowPythThresholds?: boolean;
  wardenAuthority?: string;
  resolverReputations?: Map<string, ResolverReputationRecord>;
  /**
   * Background/index mode: rank only the supplied `catalogMarkets` (already-indexed topic markets)
   * instead of fanning out to live Polymarket / Kalshi / Jupiter search APIs.
   */
  offlineCatalogOnly?: boolean;
  /** Skip the Jev Decisions pre-filter (e.g. when candidates were already scored by `topicIndex`). */
  skipDecisionPrefilter?: boolean;
}

export interface RunScoutOutput {
  topic: string;
  stance: ThesisStance;
  picks: ScoutMarketPick[];
  causalNarrative: string;
  counterTake?: string;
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

  // 1. Prioritize direct Devnet pm-AMM matches first; keep unrelated Devnet pools as small fallback padding
  const devnetFilterResult =
    input.devnetMarkets && input.devnetMarkets.length > 0
      ? dedupeReadableDevnetCandidates(input.devnetMarkets, expansion.searchQueries, {
          limit: 34,
          wardenAuthority: input.wardenAuthority,
          resolverReputations: input.resolverReputations,
        })
      : { selected: [], filteredUntrustedCount: 0 };
  const devnetPool = devnetFilterResult.selected;
  const directDevnetMatches = devnetPool.filter((m) => m.retrievalSource === 'devnet_pm_amm_match');
  const liquidDevnetFallback = devnetPool.filter((m) => m.retrievalSource !== 'devnet_pm_amm_match');

  let usedFallbackMarkets = false;
  let candidates: UnifiedCandidateMarket[] = [...directDevnetMatches];

  // 2. If few direct Devnet matches OR custom market creation is enabled, fetch Gamma, Kalshi, Jupiter (if keyed), & optional Pyth price-threshold candidates
  let kalshiCount = 0;
  let jupiterCount = 0;
  let pythCount = 0;
  const directDevnetMatchCount = directDevnetMatches.length;
  const includePythThresholds =
    input.allowPythThresholds ?? Boolean(input.allowCustomMarkets);

  if (candidates.length < 6 || directDevnetMatchCount < 3 || input.allowCustomMarkets) {
    const [gammaRes, kalshiRes, jupiterRes, pythRes] = await Promise.all([
      input.offlineCatalogOnly
        ? Promise.resolve({
            markets: matchCatalogMarkets(input.catalogMarkets ?? [], expansion.searchQueries, {
              minLiquidity: 250,
              limit: 24,
            }),
            usedFallback: false,
          })
        : searchPolymarketMarketsBatch(expansion.searchQueries, {
            minLiquidity: 500,
            limit: 24,
            catalogMarkets: input.catalogMarkets,
          }).catch(() => ({ markets: [] as GammaMarket[], usedFallback: true })),
      input.offlineCatalogOnly
        ? Promise.resolve([] as KalshiNormalizedMarket[])
        : searchKalshiMarkets(expansion.searchQueries, {
            limit: 10,
            minLiquidity: 25,
          }).catch(() => [] as KalshiNormalizedMarket[]),
      input.offlineCatalogOnly
        ? Promise.resolve([] as JupiterPredictNormalizedMarket[])
        : searchJupiterPredictMarkets(expansion.searchQueries, { limit: 8 }).catch(
            () => [] as JupiterPredictNormalizedMarket[],
          ),
      includePythThresholds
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

    for (const gm of gammaRes.markets.slice(0, 14)) {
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

    // Pad lightly with liquid Devnet pools only if off-chain search returned few candidates
    if (candidates.length < 8) {
      for (const fallbackMkt of liquidDevnetFallback.slice(0, 4)) {
        pushUnique(fallbackMkt);
      }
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

  // Pre-filter candidate relevance + YES/NO polarity with OpenRouter's decision model (Jev)
  // only when shortlisting a large unindexed candidate pool.
  const shouldRunDecisionPrefilter =
    !input.skipDecisionPrefilter &&
    !input.offlineCatalogOnly &&
    candidates.length > DEEPSEEK_SHORTLIST_LIMIT;
  const decisionPrefilter = shouldRunDecisionPrefilter
    ? await scoreCandidatesWithDecisions({
        candidates,
        topic: expansion.topic,
        stance: expansion.stance,
        rawText: input.rawText,
        causalNarrative: expansion.causalNarrative,
      })
    : null;

  let llmCandidates = candidates;
  if (decisionPrefilter && candidates.length > DEEPSEEK_SHORTLIST_LIMIT) {
    const scored = candidates.map((c, idx) => {
      const dec = decisionPrefilter.scores.get(c.conditionId.toLowerCase());
      const rel = dec?.relevance ?? 0.35;
      const devnetBoost = c.marketPda ? 0.2 : 0;
      const retrievalPrior = 0.15 * (1 - idx / candidates.length);
      return { c, rank: rel + devnetBoost + retrievalPrior };
    });
    scored.sort((a, b) => b.rank - a.rank);
    llmCandidates = scored.slice(0, DEEPSEEK_SHORTLIST_LIMIT).map((s) => s.c);
  } else if (candidates.length > DEEPSEEK_SHORTLIST_LIMIT) {
    llmCandidates = candidates.slice(0, DEEPSEEK_SHORTLIST_LIMIT);
  }

  let picks: ScoutMarketPick[] = [];
  let causalNarrative = expansion.causalNarrative;
  let counterTake: string | undefined;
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
3. Verify polarity carefully! If a question asks "BTC < $38,000" and stance is "doom" on crypto, that's YES; if a question asks "BTC above $62,000" and stance is "doom", that's NO. (Use "suggestedSideHint" when present as a fast signal, but always verify.)
4. Copy each chosen "conditionId" verbatim from "candidates", assign positive integer "weightBps" summing to 10000, set "exposureType" ("direct" | "second_order"), and write a crisp 1-sentence "rationale".
5. Also write "causalNarrative" (1-2 sharp sentences explaining the thesis across these legs) and "counterTake" (1-2 punchy contrarian sentences making the strongest FADE case against this basket).
Return JSON: { "causalNarrative": string, "counterTake": string, "picks": [ { "conditionId": string, "side": "YES" | "NO", "weightBps": number, "exposureType": "direct" | "second_order", "rationale": string } ] }.`,
      userPrompt: JSON.stringify({
        entryMode,
        rawText: input.rawText ?? null,
        topic: expansion.topic,
        stance: expansion.stance,
        causalNarrative: expansion.causalNarrative,
        candidates: llmCandidates.map((c) => {
          const dec = decisionPrefilter?.scores.get(c.conditionId.toLowerCase());
          return {
            conditionId: c.conditionId,
            question: c.question,
            yesPrice: Number(c.yesPrice.toFixed(4)),
            noPrice: Number(c.noPrice.toFixed(4)),
            liquidity: c.liquidity,
            hasLiveDevnetLiquidity: Boolean(c.marketPda),
            expiryTs: c.expiryTs ?? undefined,
            retrievalSource: c.retrievalSource,
            ...(dec
              ? {
                  relevanceScore: Number(dec.relevance.toFixed(2)),
                  ...(dec.sideConfidence >= 0.65 ? { suggestedSideHint: dec.suggestedSide } : {}),
                }
              : {}),
          };
        }),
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

    if (llmResult.causalNarrative?.trim()) {
      causalNarrative = llmResult.causalNarrative.trim();
    }
    if (llmResult.counterTake?.trim()) {
      counterTake = llmResult.counterTake.trim();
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
    console.warn('Bloomer LLM mapping failed, using decision/deterministic polarity fallback:', err);
    picks = heuristicFallbackPicks(
      llmCandidates,
      expansion.topic,
      expansion.stance,
      decisionPrefilter?.scores,
    );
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
      ...(decisionPrefilter
        ? {
            decisionPrefilter: {
              model: decisionPrefilter.model,
              latencyMs: decisionPrefilter.latencyMs,
              totalCandidates: candidates.length,
              shortlistedForLlm: llmCandidates.length,
            },
          }
        : {}),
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
    causalNarrative,
    counterTake,
    expandedQueries: expansion.searchQueries,
    usedFallbackMarkets,
    usedFallbackLlm,
    candidatesByCondition,
  };
}
