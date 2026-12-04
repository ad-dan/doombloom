import type { ScoutMarketPick, ThesisStance } from '@doomorbloom/shared';
import { z } from 'zod';
import { callStructuredJson, getLlmModel, getLlmReasoningEffort } from '../lib/llm.js';
import { searchPolymarketMarkets, type GammaMarket } from '../lib/polymarket.js';
import { appendAgentLog } from '../lib/supabase.js';

const ScoutPickSchema = z.object({
  conditionId: z.string().min(1),
  side: z.enum(['YES', 'NO']),
  weightBps: z.number().finite().positive(),
  rationale: z.string().min(3),
});

const ScoutResponseSchema = z.object({
  picks: z.array(ScoutPickSchema).min(1).max(8),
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
  const seenEvents = new Set<string>();
  const selected: GammaMarket[] = [];
  for (const m of markets) {
    if (seenEvents.has(m.eventSlug) && selected.length < 3) continue;
    seenEvents.add(m.eventSlug);
    selected.push(m);
    if (selected.length >= 3) break;
  }
  if (selected.length === 0 && markets[0]) {
    selected.push(markets[0]);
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
    };
  });
}

export interface RunScoutInput {
  thesisId?: string | null;
  topic: string;
  stance: ThesisStance;
}

export interface RunScoutOutput {
  picks: ScoutMarketPick[];
  markets: GammaMarket[];
  usedFallbackMarkets: boolean;
  usedFallbackLlm: boolean;
}

/**
 * Seekoor (`scout`): scans Polymarket Gamma API for `topic`, filters liquid binary markets,
 * and maps user Doom/Bloom conviction to 4–6 weighted YES/NO legs.
 */
export async function runScout(input: RunScoutInput): Promise<RunScoutOutput> {
  const { markets, usedFallback } = await searchPolymarketMarkets(input.topic, {
    minLiquidity: 500,
    limit: 30,
  });

  await appendAgentLog({
    thesisId: input.thesisId,
    agentRole: 'scout',
    eventType: 'gamma_scan',
    message:
      markets.length > 0
        ? `Seekoor scanned Polymarket Gamma API for "${input.topic}" and found ${markets.length} active liquid markets${
            usedFallback ? ' (including broad active fallback)' : ''
          }.`
        : `Seekoor found 0 active liquid Polymarket markets for "${input.topic}".`,
    metadata: {
      topic: input.topic,
      stance: input.stance,
      marketCount: markets.length,
      usedFallback,
      topSlugs: markets.slice(0, 5).map((m) => m.slug),
    },
  });

  if (markets.length === 0) {
    throw new Error(`No active liquid Polymarket markets found for topic "${input.topic}"`);
  }

  const marketByCondition = new Map(markets.map((m) => [m.conditionId.toLowerCase(), m]));
  const candidates = markets.slice(0, 20).map((m) => ({
    conditionId: m.conditionId,
    eventSlug: m.eventSlug,
    question: m.question,
    yesPrice: Number(m.yesPrice.toFixed(4)),
    noPrice: Number(m.noPrice.toFixed(4)),
    liquidityUsd: Math.round(m.liquidity),
    volume24hrUsd: Math.round(m.volume24hr),
  }));

  let picks: ScoutMarketPick[] = [];
  let usedFallbackLlm = false;

  const llmModel = getLlmModel();
  const reasoningEffort = getLlmReasoningEffort(llmModel);

  try {
    const llmResult = await callStructuredJson({
      model: llmModel,
      reasoningEffort,
      systemPrompt: `You are Seekoor (scout), an expert prediction-market strategist.
Given a user's topic and stance ("doom" = bearish / negative / adverse / failure outcomes for the topic; "bloom" = bullish / positive / success / growth outcomes for the topic), select 4 to 6 distinct liquid markets from the provided candidates that genuinely express directional exposure to the thesis (fewer only if fewer than 4 thesis-relevant candidates exist).
Prefer distinct eventSlug values (at most one market per eventSlug when distinct events are available) so the basket stays diversified.
Pay careful attention to inverse phrasing! For example, under stance="doom" for topic="Trump", "Will Pete Hegseth leave the Trump administration?" is a negative event so side="YES"; "Will Trump pass tax cuts?" is a positive event so side="NO".
Copy each chosen market's "conditionId" verbatim from candidates and keep each "rationale" concise (1-2 sentences).
Return a JSON object: { "picks": [ { "conditionId": string, "side": "YES" | "NO", "weightBps": number, "rationale": string } ] } where weightBps are positive numbers summing to 10000.`,
      userPrompt: JSON.stringify({
        topic: input.topic,
        stance: input.stance,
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

    const valid = Array.from(deduped.values()).slice(0, 6);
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
      };
    });
  } catch (err) {
    usedFallbackLlm = true;
    console.warn('Seekoor LLM mapping failed, using deterministic polarity fallback:', err);
    picks = heuristicFallbackPicks(markets, input.topic, input.stance);
  }

  await appendAgentLog({
    thesisId: input.thesisId,
    agentRole: 'scout',
    eventType: 'llm_mapping',
    message: `Seekoor mapped "${input.topic}" (${input.stance.toUpperCase()}) into ${picks.length} Polymarket positions${
      usedFallbackLlm ? ' (deterministic fallback)' : ''
    }.`,
    metadata: {
      topic: input.topic,
      stance: input.stance,
      llmModel,
      reasoningEffort: reasoningEffort ?? null,
      usedFallbackLlm,
      picks: picks.map((p) => ({
        question: p.question,
        side: p.side,
        entryPrice: p.entryPrice,
        weightBps: p.weightBps,
        rationale: p.rationale,
      })),
    },
  });

  return {
    picks,
    markets,
    usedFallbackMarkets: usedFallback,
    usedFallbackLlm,
  };
}
