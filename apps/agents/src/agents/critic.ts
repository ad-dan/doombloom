import type {
  CriticAuditResult,
  CriticVerdict,
  ScoutMarketPick,
  ThesisStance,
} from '@doomorbloom/shared';
import { z } from 'zod';
import { callStructuredJson, getLlmModel, getLlmReasoningEffort } from '../lib/llm.js';
import type { GammaMarket } from '../lib/polymarket.js';
import { appendAgentLog } from '../lib/supabase.js';
import { normalizeWeightsTo10000 } from './scout.js';

const CriticDecisionSchema = z.object({
  conditionId: z.string().min(1),
  action: z.enum(['KEEP', 'FLIP', 'DROP']),
  adjustedWeightBps: z.preprocess(
    (val) => (val === null || val === 0 ? undefined : val),
    z.number().finite().positive().optional(),
  ),
  reason: z.string().min(3),
});

const CriticResponseSchema = z.object({
  summary: z.string().min(5),
  decisions: z.array(CriticDecisionSchema).min(1),
});

export interface RunCriticInput {
  thesisId?: string | null;
  topic: string;
  stance: ThesisStance;
  candidatePicks: ScoutMarketPick[];
  markets: GammaMarket[];
}

/**
 * Doomoor (`critic`): read-only adversarial auditor sitting between `scout` and `trader`.
 * Checks polarity / double-negative framing, liquidity, price bounds, and event correlation.
 */
export async function runCritic(input: RunCriticInput): Promise<CriticAuditResult> {
  const marketByCondition = new Map(input.markets.map((m) => [m.conditionId.toLowerCase(), m]));
  const rejectedIds = new Set<string>();
  const ruleNotes: string[] = [];

  // 1. Deterministic pre-audit rule checks (bounds, liquidity, duplicate event correlation)
  const rulePassed: ScoutMarketPick[] = [];
  const seenEvents = new Set<string>();
  const distinctEventsAvailable = new Set(input.candidatePicks.map((p) => {
    const m = marketByCondition.get(p.conditionId.toLowerCase());
    return m?.eventSlug || p.marketSlug;
  })).size;

  for (const pick of input.candidatePicks) {
    const m = marketByCondition.get(pick.conditionId.toLowerCase());
    if (!m) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(`Dropped ${pick.marketSlug}: missing live Gamma market snapshot.`);
      continue;
    }
    if (pick.entryPrice < 0.02 || pick.entryPrice > 0.98) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(`Dropped ${pick.marketSlug}: price ${pick.entryPrice} outside safe [0.02, 0.98] range.`);
      continue;
    }
    if (pick.liquidity < 500) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(`Dropped ${pick.marketSlug}: insufficient liquidity ($${Math.round(pick.liquidity)}).`);
      continue;
    }

    const evSlug = m.eventSlug || m.slug;
    if (distinctEventsAvailable >= 2 && seenEvents.has(evSlug)) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(`Dropped ${pick.marketSlug}: correlated duplicate under event "${evSlug}".`);
      continue;
    }
    seenEvents.add(evSlug);
    rulePassed.push(pick);
  }

  let adjustedAny = rejectedIds.size > 0;
  let approvedPicks: ScoutMarketPick[] = [...rulePassed];
  let summary = '';

  const llmModel = getLlmModel();
  const reasoningEffort = getLlmReasoningEffort(llmModel);

  // 2. Adversarial LLM polarity & framing audit on remaining picks
  if (rulePassed.length > 0) {
    try {
      const llmAudit = await callStructuredJson({
        model: llmModel,
        reasoningEffort,
        systemPrompt: `You are Doomoor (critic), an adversarial risk & polarity auditor for prediction-market baskets.
Your job is to audit Seekoor's proposed YES/NO picks BEFORE any on-chain transaction is signed.
Return one decision per pick (copying each "conditionId" verbatim):
- Check for inverse-phrasing / double-negative mistakes against topic + stance ("doom" = bad/adverse/bearish for topic, "bloom" = good/favorable/bullish for topic).
- Use "FLIP" if the market is relevant but the YES/NO side is backwards!
- Use "DROP" if the market is irrelevant to the topic, stale, or clearly bad risk.
- Use "KEEP" if the polarity and thesis alignment are sound (you may optionally set positive integer "adjustedWeightBps", or omit it).
Keep "summary" and each "reason" concise (1-2 sentences).
Return a JSON object: { "summary": string, "decisions": [ { "conditionId": string, "action": "KEEP" | "FLIP" | "DROP", "adjustedWeightBps"?: number, "reason": string } ] }.`,
        userPrompt: JSON.stringify({
          topic: input.topic,
          stance: input.stance,
          picks: rulePassed.map((p) => ({
            conditionId: p.conditionId,
            question: p.question,
            proposedSide: p.side,
            entryPrice: p.entryPrice,
            weightBps: p.weightBps,
            liquidityUsd: Math.round(p.liquidity),
            volume24hrUsd: Math.round(p.volume24hr),
            scoutRationale: p.rationale,
          })),
        }),
        schema: CriticResponseSchema,
      });

      const decisionMap = new Map(
        llmAudit.decisions.map((d) => [d.conditionId.toLowerCase(), d]),
      );

      const postLlm: ScoutMarketPick[] = [];
      for (const pick of rulePassed) {
        const decision = decisionMap.get(pick.conditionId.toLowerCase());
        if (!decision) {
          postLlm.push(pick);
          continue;
        }
        if (decision.action === 'DROP') {
          rejectedIds.add(pick.conditionId);
          adjustedAny = true;
          ruleNotes.push(`Doomoor dropped "${pick.question}": ${decision.reason}`);
          continue;
        }
        if (decision.action === 'FLIP') {
          const m = marketByCondition.get(pick.conditionId.toLowerCase())!;
          const flippedSide = pick.side === 'YES' ? 'NO' : 'YES';
          const flippedPrice = flippedSide === 'YES' ? m.yesPrice : m.noPrice;
          adjustedAny = true;
          ruleNotes.push(`Doomoor flipped "${pick.question}" ${pick.side} -> ${flippedSide}: ${decision.reason}`);
          postLlm.push({
            ...pick,
            side: flippedSide,
            entryPrice: flippedPrice,
            weightBps: decision.adjustedWeightBps ?? pick.weightBps,
            rationale: `${pick.rationale} [Critic flipped ${pick.side}->${flippedSide}: ${decision.reason}]`,
          });
          continue;
        }
        // KEEP
        if (
          decision.adjustedWeightBps &&
          Math.abs(decision.adjustedWeightBps - pick.weightBps) > 50
        ) {
          adjustedAny = true;
        }
        postLlm.push({
          ...pick,
          weightBps: decision.adjustedWeightBps ?? pick.weightBps,
        });
      }

      approvedPicks = postLlm;
      summary = llmAudit.summary.trim();
    } catch (err) {
      console.warn('Doomoor LLM audit failed, retaining rule-checked picks:', err);
      summary = 'Rule-based liquidity, bounds, and correlation audit completed (LLM auditor unavailable).';
    }
  } else {
    summary = 'All candidate picks failed deterministic liquidity, bounds, or correlation checks.';
  }

  // Re-normalize surviving weights to exactly 10_000 bps
  if (approvedPicks.length > 0) {
    const normalizedWeights = normalizeWeightsTo10000(approvedPicks.map((p) => p.weightBps));
    approvedPicks = approvedPicks.map((p, idx) => ({
      ...p,
      weightBps: normalizedWeights[idx],
    }));
  }

  const verdict: CriticVerdict =
    approvedPicks.length === 0 ? 'REJECTED' : adjustedAny ? 'ADJUSTED' : 'APPROVED';

  const fullSummary = [summary, ...ruleNotes].filter(Boolean).join(' | ');
  const rejectedConditionIds = Array.from(rejectedIds);

  await appendAgentLog({
    thesisId: input.thesisId,
    agentRole: 'critic',
    eventType: 'critic_audit',
    message: `Doomoor verdict: ${verdict} (${approvedPicks.length} approved, ${rejectedConditionIds.length} rejected). ${summary}`,
    metadata: {
      verdict,
      llmModel,
      reasoningEffort: reasoningEffort ?? null,
      summary: fullSummary,
      beforeCount: input.candidatePicks.length,
      afterCount: approvedPicks.length,
      rejectedConditionIds,
      approvedPicks: approvedPicks.map((p) => ({
        conditionId: p.conditionId,
        question: p.question,
        side: p.side,
        entryPrice: p.entryPrice,
        weightBps: p.weightBps,
      })),
    },
  });

  return {
    verdict,
    summary: fullSummary,
    approvedPicks,
    rejectedConditionIds,
  };
}
