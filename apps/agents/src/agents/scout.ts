import type { ScoutMarketPick, ThesisStance } from '@doomorbloom/shared';
import { z } from 'zod';
import { callStructuredJson, getLlmModel, getLlmReasoningEffort } from '../lib/llm.js';
import {
  diversifyMarketsByEvent,
  scoreMarket,
  searchPolymarketMarketsBatch,
  type GammaMarket,
} from '../lib/polymarket.js';
import { appendAgentLog } from '../lib/supabase.js';

const ThesisExpansionSchema = z.object({
  causalNarrative: z.string().min(10).max(500),
  searchQueries: z.array(z.string().min(2).max(60)).min(1).max(7),
});

const EventShortlistSchema = z.object({
  selectedEventSlugs: z.array(z.string().min(1)).min(1).max(18),
});

const ScoutPickSchema = z.object({
  conditionId: z.string().min(1),
  side: z.enum(['YES', 'NO']),
  weightBps: z.number().finite().positive(),
  exposureType: z.enum(['direct', 'second_order']).optional().default('direct'),
  rationale: z.string().min(3),
});

const ScoutResponseSchema = z.object({
  picks: z.array(ScoutPickSchema).min(1).max(6),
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
];

function heuristicFallbackPicks(
  markets: GammaMarket[],
  topic: string,
  stance: ThesisStance,
): ScoutMarketPick[] {
  // Prefer literal direct topic matches for keyword-based fallback polarity
  const directPool = markets.filter((m) => m.retrievalSource === 'direct');
  const pool = directPool.length > 0 ? directPool : markets;

  const seenEvents = new Set<string>();
  const selected: GammaMarket[] = [];
  for (const m of pool) {
    if (seenEvents.has(m.eventSlug) && selected.length < 3) continue;
    seenEvents.add(m.eventSlug);
    selected.push(m);
    if (selected.length >= 3) break;
  }
  if (selected.length === 0 && pool[0]) {
    selected.push(pool[0]);
  }

  const weights = normalizeWeightsTo10000(selected.map(() => 1));
  return selected.map((m, idx) => {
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
      marketSlug: m.slug,
      question: m.question,
      side,
      entryPrice,
      weightBps: weights[idx],
      rationale: `Fallback ${stance.toUpperCase()} polarity mapping for "${topic}" on active Polymarket question.`,
      liquidity: m.liquidity,
      volume24hr: m.volume24hr,
      exposureType: 'direct',
    };
  });
}

async function expandThesisQueries(
  topic: string,
  stance: ThesisStance,
  model: string,
): Promise<{ causalNarrative: string; searchQueries: string[] }> {
  const defaultNarrative = `${stance === 'doom' ? 'Bearish' : 'Bullish'} directional thesis on "${topic}" across direct and correlated Polymarket outcomes.`;

  try {
    const result = await callStructuredJson({
      model,
      reasoningEffort: 'low',
      maxTokens: 4_096,
      timeoutMs: 30_000,
      systemPrompt: `You are Bloomer (scout), decomposing a user's prediction-market conviction into direct and second-order search queries.
Given a "topic" and "stance" ("doom" = bearish / adverse / failure / downside risk; "bloom" = bullish / favorable / upside / winning outcomes):
1. Write a concise "causalNarrative" (1-2 sentences) describing ONE coherent real-world / macro / competitive transmission thesis for how this stance plays out—including second-order effects.
   Examples:
   - topic="Trump", stance="doom": political/approval setbacks PLUS macro/geopolitical spillover such as Middle East/Iran supply risks pushing oil prices higher, tariff-driven inflation keeping Fed rates elevated, or recession/midterm headwinds.
   - topic="Lamine Yamal", stance="bloom": individual award upside (Ballon d'Or) PLUS Barcelona domestic/Champions League titles and Spain international tournament success.
   - topic="NVIDIA", stance="doom": AI capex deceleration, stricter China export controls, or broader AI valuation cooling.
2. Output 4 to 7 short Polymarket search queries ("searchQueries", 1-3 words each). Put the literal topic first, followed by the highest-signal correlated drivers or related teams/macro themes.
Return JSON: { "causalNarrative": string, "searchQueries": string[] }.`,
      userPrompt: JSON.stringify({ topic, stance }),
      schema: ThesisExpansionSchema,
    });

    const dedupedQueries: string[] = [topic.trim()];
    const seen = new Set<string>([topic.trim().toLowerCase()]);
    for (const q of result.searchQueries) {
      const clean = q.trim();
      if (clean.length < 2) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      dedupedQueries.push(clean);
      if (dedupedQueries.length >= 7) break;
    }

    return {
      causalNarrative: result.causalNarrative.trim(),
      searchQueries: dedupedQueries,
    };
  } catch (err) {
    console.warn('Bloomer query expansion failed, using direct topic only:', err);
    return {
      causalNarrative: defaultNarrative,
      searchQueries: [topic.trim()],
    };
  }
}

async function shortlistCandidateMarkets(params: {
  topic: string;
  stance: ThesisStance;
  causalNarrative: string;
  expandedQueries: string[];
  markets: GammaMarket[];
  model: string;
  targetMarketCount: number;
}): Promise<{ shortlisted: GammaMarket[]; shortlistedEventCount: number }> {
  const { markets, targetMarketCount } = params;
  const eventGroups = new Map<string, GammaMarket[]>();
  for (const m of markets) {
    const key = m.eventSlug || m.slug;
    const list = eventGroups.get(key);
    if (list) list.push(m);
    else eventGroups.set(key, [m]);
  }

  if (eventGroups.size <= 24 && markets.length <= targetMarketCount) {
    return {
      shortlisted: diversifyMarketsByEvent(markets, targetMarketCount, params.expandedQueries),
      shortlistedEventCount: eventGroups.size,
    };
  }

  const eventSummaries = Array.from(eventGroups.entries())
    .map(([eventSlug, group]) => {
      const sorted = [...group].sort((a, b) => scoreMarket(b) - scoreMarket(a));
      const hasDirect = sorted.some((m) => m.retrievalSource === 'direct');
      const totalLiquidity = sorted.reduce((acc, m) => acc + m.liquidity, 0);
      const totalVol24hr = sorted.reduce((acc, m) => acc + m.volume24hr, 0);
      return {
        eventSlug,
        title: sorted[0]?.eventTitle || eventSlug,
        tags: sorted[0]?.tags.slice(0, 4) ?? [],
        hasDirectMatch: hasDirect,
        sampleQuestions: sorted.slice(0, 2).map((m) => m.question),
        liquidityUsd: Math.round(totalLiquidity),
        volume24hrUsd: Math.round(totalVol24hr),
        score: (hasDirect ? 10 : 0) + Math.log10(totalVol24hr + 1) * 2 + Math.log10(totalLiquidity + 1),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 60);

  try {
    const res = await callStructuredJson({
      model: params.model,
      reasoningEffort: 'low',
      maxTokens: 4_096,
      timeoutMs: 30_000,
      systemPrompt: `You are Bloomer (scout), selecting the most promising Polymarket event clusters for a conviction thesis.
From the event summaries below, pick 10 to 16 distinct "eventSlug" values that offer the strongest direct OR coherent second-order/macro/cross-market exposure to the thesis.
Include both direct entity events (when available) and high-conviction correlated macro, geopolitical, or team/player championship events matching the causal narrative.
Copy each "eventSlug" verbatim. Return JSON: { "selectedEventSlugs": string[] }.`,
      userPrompt: JSON.stringify({
        topic: params.topic,
        stance: params.stance,
        causalNarrative: params.causalNarrative,
        events: eventSummaries.map(({ score: _score, ...rest }) => rest),
      }),
      schema: EventShortlistSchema,
    });

    const chosenKeys = new Set(res.selectedEventSlugs.map((s) => s.trim().toLowerCase()));
    const pickedPool = markets.filter((m) => chosenKeys.has((m.eventSlug || m.slug).toLowerCase()));
    // Always preserve top direct hits in case the shortlist focused mostly on macro angles
    const directHits = markets.filter((m) => m.retrievalSource === 'direct').slice(0, 12);
    const mergedMap = new Map<string, GammaMarket>();
    for (const m of [...pickedPool, ...directHits]) {
      const k = m.conditionId.toLowerCase();
      if (!mergedMap.has(k)) mergedMap.set(k, m);
    }

    const merged = Array.from(mergedMap.values());
    if (merged.length > 0) {
      return {
        shortlisted: diversifyMarketsByEvent(merged, targetMarketCount, params.expandedQueries),
        shortlistedEventCount: chosenKeys.size,
      };
    }
  } catch (err) {
    console.warn('Bloomer event shortlist failed, using diversified top pool:', err);
  }

  return {
    shortlisted: diversifyMarketsByEvent(markets, targetMarketCount, params.expandedQueries),
    shortlistedEventCount: eventGroups.size,
  };
}

export interface RunScoutInput {
  thesisId?: string | null;
  topic: string;
  stance: ThesisStance;
  catalogMarkets?: GammaMarket[];
}

export interface RunScoutOutput {
  picks: ScoutMarketPick[];
  markets: GammaMarket[];
  causalNarrative: string;
  expandedQueries: string[];
  usedFallbackMarkets: boolean;
  usedFallbackLlm: boolean;
}

/**
 * Bloomer (`scout`): expands `topic` + `stance` into causal drivers, scans Polymarket Gamma API
 * + cached deep market catalog, filters liquid binary markets, and maps conviction to 3–4 weighted YES/NO legs
 * across direct and second-order exposures.
 */
export async function runScout(input: RunScoutInput): Promise<RunScoutOutput> {
  const llmModel = getLlmModel();
  const reasoningEffort = getLlmReasoningEffort(llmModel);

  const expansion = await expandThesisQueries(input.topic, input.stance, llmModel);

  const {
    markets,
    directCount,
    expandedCount,
    catalogMatchedCount,
    usedFallback,
  } = await searchPolymarketMarketsBatch(expansion.searchQueries, {
    minLiquidity: 500,
    limit: 120,
    catalogMarkets: input.catalogMarkets,
  });

  await appendAgentLog({
    thesisId: input.thesisId,
    agentRole: 'scout',
    eventType: 'gamma_scan',
    message:
      markets.length > 0
        ? `Bloomer expanded "${input.topic}" (${input.stance.toUpperCase()}) into ${expansion.searchQueries.length} queries [${expansion.searchQueries.join(', ')}] and gathered ${markets.length} active liquid markets (${directCount} direct, ${expandedCount} causal search, ${catalogMatchedCount} catalog).`
        : `Bloomer found 0 active liquid Polymarket markets for "${input.topic}".`,
    metadata: {
      topic: input.topic,
      stance: input.stance,
      causalNarrative: expansion.causalNarrative,
      expandedQueries: expansion.searchQueries,
      marketCount: markets.length,
      directCount,
      expandedCount,
      catalogMatchedCount,
      catalogPoolSize: input.catalogMarkets?.length ?? 0,
      usedFallback,
      topSlugs: markets.slice(0, 6).map((m) => m.slug),
    },
  });

  if (markets.length === 0) {
    throw new Error(`No active liquid Polymarket markets found for topic "${input.topic}"`);
  }

  const { shortlisted, shortlistedEventCount } = await shortlistCandidateMarkets({
    topic: input.topic,
    stance: input.stance,
    causalNarrative: expansion.causalNarrative,
    expandedQueries: expansion.searchQueries,
    markets,
    model: llmModel,
    targetMarketCount: 36,
  });

  const marketByCondition = new Map(markets.map((m) => [m.conditionId.toLowerCase(), m]));
  const candidates = shortlisted.map((m) => ({
    conditionId: m.conditionId,
    eventSlug: m.eventSlug,
    eventTitle: m.eventTitle || undefined,
    tags: m.tags.length > 0 ? m.tags.slice(0, 4) : undefined,
    question: m.question,
    descriptionSnippet: m.description ? m.description.slice(0, 220) : undefined,
    endDate: m.endDate,
    yesPrice: Number(m.yesPrice.toFixed(4)),
    noPrice: Number(m.noPrice.toFixed(4)),
    liquidityUsd: Math.round(m.liquidity),
    volume24hrUsd: Math.round(m.volume24hr),
    retrievalSource: m.retrievalSource ?? 'catalog',
  }));

  let picks: ScoutMarketPick[] = [];
  let usedFallbackLlm = false;

  try {
    const llmResult = await callStructuredJson({
      model: llmModel,
      reasoningEffort,
      systemPrompt: `You are Bloomer (scout), an expert prediction-market strategist.
Given a user's topic, stance ("doom" = bearish / negative / adverse / failure outcomes for the topic; "bloom" = bullish / positive / success / growth outcomes for the topic), and causal narrative, select 3 to 4 distinct liquid markets from the provided candidates that genuinely express directional exposure to the thesis (fewer only if fewer than 3 thesis-relevant candidates exist).

Intelligence & second-order selection rules:
1. You may combine DIRECT markets (explicitly mentioning the topic) with SECOND-ORDER / correlated markets (macro, geopolitical, policy, energy/commodities, or team/tournament titles linked to a player) that express the causal narrative—even if the topic name does not appear in the market question! For example, bearish on Trump can legitimately select oil price, Iran escalation, tariff/inflation, or Fed rate markets if they follow one coherent macro story.
2. Keep the basket CAUSALLY COHERENT: all selected legs must fit one consistent real-world scenario and must NOT contradict each other (e.g., do not pair deflationary demand-collapse bets with runaway commodity spike bets without a clear supply-shock thesis).
3. Prefer distinct eventSlug values (at most one market per eventSlug when distinct events are available) so the basket stays diversified.
4. Pay careful attention to inverse phrasing and causal polarity! Copy each chosen market's "conditionId" verbatim from candidates, set "exposureType" to "direct" or "second_order", and in "rationale" (1-2 sentences) explicitly state the causal bridge to the thesis and why YES/NO matches the stance.
Return a JSON object: { "picks": [ { "conditionId": string, "side": "YES" | "NO", "weightBps": number, "exposureType": "direct" | "second_order", "rationale": string } ] } where weightBps are positive numbers summing to 10000.`,
      userPrompt: JSON.stringify({
        topic: input.topic,
        stance: input.stance,
        causalNarrative: expansion.causalNarrative,
        candidates,
      }),
      schema: ScoutResponseSchema,
    });

    const deduped = new Map<string, (typeof llmResult.picks)[number]>();
    for (const p of llmResult.picks) {
      const key = p.conditionId.toLowerCase();
      if (marketByCondition.has(key) && !deduped.has(key)) {
        deduped.set(key, p);
      }
    }

    const valid = Array.from(deduped.values()).slice(0, 4);
    if (valid.length === 0) {
      throw new Error('LLM returned 0 valid conditionIds from candidate list');
    }

    const weights = normalizeWeightsTo10000(valid.map((v) => v.weightBps));
    picks = valid.map((v, idx) => {
      const m = marketByCondition.get(v.conditionId.toLowerCase())!;
      return {
        conditionId: m.conditionId,
        marketSlug: m.slug,
        question: m.question,
        side: v.side,
        entryPrice: v.side === 'YES' ? m.yesPrice : m.noPrice,
        weightBps: weights[idx],
        rationale: v.rationale.trim(),
        liquidity: m.liquidity,
        volume24hr: m.volume24hr,
        exposureType: v.exposureType ?? 'direct',
      };
    });
  } catch (err) {
    usedFallbackLlm = true;
    console.warn('Bloomer LLM mapping failed, using deterministic polarity fallback:', err);
    picks = heuristicFallbackPicks(markets, input.topic, input.stance);
  }

  const secondOrderCount = picks.filter((p) => p.exposureType === 'second_order').length;

  await appendAgentLog({
    thesisId: input.thesisId,
    agentRole: 'scout',
    eventType: 'llm_mapping',
    message: `Bloomer mapped "${input.topic}" (${input.stance.toUpperCase()}) into ${picks.length} Polymarket positions${
      secondOrderCount > 0 ? ` (${secondOrderCount} second-order)` : ''
    }${usedFallbackLlm ? ' (deterministic fallback)' : ''}.`,
    metadata: {
      topic: input.topic,
      stance: input.stance,
      causalNarrative: expansion.causalNarrative,
      expandedQueries: expansion.searchQueries,
      shortlistedEventCount,
      llmModel,
      reasoningEffort: reasoningEffort ?? null,
      usedFallbackLlm,
      picks: picks.map((p) => ({
        question: p.question,
        side: p.side,
        entryPrice: p.entryPrice,
        weightBps: p.weightBps,
        exposureType: p.exposureType ?? 'direct',
        rationale: p.rationale,
      })),
    },
  });

  return {
    picks,
    markets,
    causalNarrative: expansion.causalNarrative,
    expandedQueries: expansion.searchQueries,
    usedFallbackMarkets: usedFallback,
    usedFallbackLlm,
  };
}
