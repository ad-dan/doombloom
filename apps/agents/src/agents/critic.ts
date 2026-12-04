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
  causalThesis?: string;
  candidatePicks: ScoutMarketPick[];
  markets: GammaMarket[];
}

/**
 * Doomer (`critic`): read-only adversarial auditor sitting between `scout` and `trader`.
 * Checks causal plausibility, cross-leg coherence, polarity / double-negative framing,
 * liquidity, price bounds, and event correlation.
 */
export async function runCritic(input: RunCriticInput): Promise<CriticAuditResult> {
  const marketByCondition = new Map(input.markets.map((m) => [m.conditionId.toLowerCase(), m]));
  const rejectedIds = new Set<string>();
  const ruleNotes: string[] = [];

  // 1. Deterministic pre-audit rule checks (bounds, liquidity, duplicate event correlation)
  const rulePassed: ScoutMarketPick[] = [];
  const seenEvents = new Set<string>();
  const distinctEventsAvailable = new Set(
    input.candidatePicks.map((p) => {
      const m = marketByCondition.get(p.conditionId.toLowerCase());
      return m?.eventSlug || p.marketSlug;
    }),
  ).size;

  for (const pick of input.candidatePicks) {
    const m = marketByCondition.get(pick.conditionId.toLowerCase());
    if (!m) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(`Dropped ${pick.marketSlug}: missing live Gamma market snapshot.`);
      continue;
    }
    if (pick.entryPrice < 0.02 || pick.entryPrice > 0.98) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(
        `Dropped ${pick.marketSlug}: price ${pick.entryPrice} outside safe [0.02, 0.98] range.`,
      );
      continue;
    }
    if (pick.liquidity < 500) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(
        `Dropped ${pick.marketSlug}: insufficient liquidity ($${Math.round(pick.liquidity)}).`,
      );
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

  // 2. Adversarial LLM causal-alignment, coherence & polarity audit on remaining picks
  if (rulePassed.length > 0) {
    try {
      const llmAudit = await callStructuredJson({
        model: llmModel,
        reasoningEffort,
        systemPrompt: `You are Doomer (critic), an adversarial risk, causal-coherence & polarity auditor for prediction-market baskets.
Your job is to audit Bloomer's proposed YES/NO picks BEFORE any on-chain transaction is signed.
Return one decision per pick (copying each "conditionId" verbatim):
- Second-order / correlated plays are VALID when well-reasoned: do NOT drop a market solely because the literal topic string does not appear in "question" (e.g., oil price, Iran, or tariff/Fed markets for a bearish Trump thesis, or club/national team championships for a star athlete). Evaluate the causal link in "scoutRationale" and "causalThesis".
- Check for inverse-phrasing / double-negative mistakes and causal direction errors against topic + stance ("doom" = bad/adverse/bearish for topic, "bloom" = good/favorable/bullish for topic).
- Use "FLIP" if the market and causal thesis are sound, but the YES/NO side is backwards!
- Use "DROP" ONLY if the causal link is genuinely tenuous/arbitrary, the leg contradicts the other legs in the basket (e.g. simultaneously betting on recession demand collapse and runaway commodity boom without a shared supply-shock thesis), or the market is stale/bad risk.
- Use "KEEP" if the causal alignment, basket coherence, and polarity are sound (you may optionally set positive integer "adjustedWeightBps", or omit it).
Keep "summary" and each "reason" concise (1-2 sentences).
Return a JSON object: { "summary": string, "decisions": [ { "conditionId": string, "action": "KEEP" | "FLIP" | "DROP", "adjustedWeightBps"?: number, "reason": string } ] }.`,
        userPrompt: JSON.stringify({
          topic: input.topic,
          stance: input.stance,
          causalThesis: input.causalThesis,
          picks: rulePassed.map((p) => {
            const m = marketByCondition.get(p.conditionId.toLowerCase());
            return {
              conditionId: p.conditionId,
              eventTitle: m?.eventTitle || undefined,
              tags: m?.tags.slice(0, 4),
              endDate: m?.endDate ?? undefined,
              question: p.question,
              exposureType: p.exposureType ?? 'direct',
              proposedSide: p.side,
              entryPrice: p.entryPrice,
              weightBps: p.weightBps,
              liquidityUsd: Math.round(p.liquidity),
              volume24hrUsd: Math.round(p.volume24hr),
              scoutRationale: p.rationale,
            };
          }),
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
          ruleNotes.push(`Doomer dropped "${pick.question}": ${decision.reason}`);
          continue;
        }
        if (decision.action === 'FLIP') {
          const m = marketByCondition.get(pick.conditionId.toLowerCase())!;
          const flippedSide = pick.side === 'YES' ? 'NO' : 'YES';
          const flippedPrice = flippedSide === 'YES' ? m.yesPrice : m.noPrice;
          adjustedAny = true;
          ruleNotes.push(
            `Doomer flipped "${pick.question}" ${pick.side} -> ${flippedSide}: ${decision.reason}`,
          );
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
      console.warn('Doomer LLM audit failed, retaining rule-checked picks:', err);
      summary =
        'Rule-based liquidity, bounds, and correlation audit completed (LLM auditor unavailable).';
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
    message: `Doomer verdict: ${verdict} (${approvedPicks.length} approved, ${rejectedConditionIds.length} rejected). ${summary}`,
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
        exposureType: p.exposureType ?? 'direct',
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
