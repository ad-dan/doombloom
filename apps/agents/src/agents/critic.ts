import type {
  CriticAuditResult,
  CriticVerdict,
  ScoutMarketPick,
  ThesisStance,
} from '@doomorbloom/shared';
import { z } from 'zod';
import { callStructuredJson, getLlmModel, getLlmReasoningEffort } from '../lib/llm.js';
import { getResolverPolicyMode } from '../lib/resolver-reputation.js';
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
  counterTake: z.string().min(8).max(320),
  decisions: z.array(CriticDecisionSchema).min(1),
});

export interface CriticMarketContext {
  conditionId: string;
  marketSlug: string;
  question: string;
  yesPrice: number;
  noPrice: number;
  liquidity: number;
  volume24hr: number;
  expiryTs?: string | null;
}

export interface RunCriticInput {
  thesisId?: string | null;
  topic: string;
  stance: ThesisStance;
  rawText?: string | null;
  causalThesis?: string;
  candidatePicks: ScoutMarketPick[];
  markets?: Map<string, CriticMarketContext>;
  evaluateAuthority?: (authority: string) => { allowed: boolean; reason?: string };
}

function buildFallbackCounterTake(topic: string, stance: ThesisStance): string {
  return stance === 'doom'
    ? `Contrarian FADE: If "${topic}" resilience holds and liquidity squeezes shorts, every bearish leg snaps back hard.`
    : `Contrarian FADE: Consensus is already pricing "${topic}" perfection — macro drag or a late miss flips all YES legs lower.`;
}

/**
 * Doomer (`critic`): adversarial auditor sitting between `scout` and `trader`.
 * Checks causal plausibility, cross-leg coherence, inverse-question polarity,
 * price bounds, and generates the crisp FADE Counter-Take shown on social cards.
 */
export async function runCritic(input: RunCriticInput): Promise<CriticAuditResult> {
  const rejectedIds = new Set<string>();
  const ruleNotes: string[] = [];

  // 1. Deterministic pre-audit checks (price bounds, duplicate conditionIds/questions)
  const rulePassed: ScoutMarketPick[] = [];
  const seenQuestions = new Set<string>();
  const seenConditions = new Set<string>();

  for (const pick of input.candidatePicks) {
    const condKey = pick.conditionId.toLowerCase();
    const normQ = pick.question.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seenConditions.has(condKey) || (input.candidatePicks.length >= 2 && seenQuestions.has(normQ))) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(`Dropped duplicate leg "${pick.question}".`);
      continue;
    }
    if (pick.entryPrice < 0.02 || pick.entryPrice > 0.98) {
      rejectedIds.add(pick.conditionId);
      ruleNotes.push(`Dropped "${pick.question}": price ${pick.entryPrice} outside [0.02, 0.98].`);
      continue;
    }
    if (pick.creatorAuthority) {
      if (input.evaluateAuthority) {
        const trust = input.evaluateAuthority(pick.creatorAuthority);
        if (!trust.allowed) {
          rejectedIds.add(pick.conditionId);
          ruleNotes.push(`Dropped "${pick.question}": ${trust.reason ?? 'untrusted resolver authority'}`);
          continue;
        }
      } else if (
        pick.resolverTrust?.tier === 'BLOCKED' ||
        (getResolverPolicyMode() !== 'open' && pick.resolverTrust?.tier === 'UNTRUSTED')
      ) {
        rejectedIds.add(pick.conditionId);
        ruleNotes.push(
          `Dropped "${pick.question}": resolver ${pick.creatorAuthority.slice(0, 6)}... is ${pick.resolverTrust.tier}.`,
        );
        continue;
      }
    }
    seenConditions.add(condKey);
    seenQuestions.add(normQ);
    rulePassed.push(pick);
  }

  let adjustedAny = rejectedIds.size > 0;
  let approvedPicks: ScoutMarketPick[] = [...rulePassed];
  let summary = '';
  let counterTake = buildFallbackCounterTake(input.topic, input.stance);

  const llmModel = getLlmModel();
  const reasoningEffort = getLlmReasoningEffort(llmModel);

  // 2. Adversarial LLM audit + FADE counter-take generation
  if (rulePassed.length > 0) {
    try {
      const llmAudit = await callStructuredJson({
        model: llmModel,
        reasoningEffort,
        systemPrompt: `You are Doomer (critic), an adversarial risk auditor and contrarian strategist for prediction-market baskets on Predict pm-AMM.
1. Audit each of Bloomer's picks (copy each "conditionId" verbatim):
   - "FLIP" if the leg fits the thesis narrative but YES/NO polarity is inverted (watch out for "<", "below", "cut", "not").
   - "DROP" ONLY if the leg contradicts the other legs or is clearly irrelevant (keep at least 1 leg unless all are nonsensical).
   - "KEEP" if sound (optionally adjust "adjustedWeightBps").
2. Write "summary" (1 concise sentence explaining the audit verdict).
3. Write "counterTake" (1-2 punchy, sharp contrarian sentences making the strongest FADE case against this basket so FADE traders have a clear opposing conviction).
Return JSON: { "summary": string, "counterTake": string, "decisions": [ { "conditionId": string, "action": "KEEP" | "FLIP" | "DROP", "adjustedWeightBps"?: number, "reason": string } ] }.`,
        userPrompt: JSON.stringify({
          topic: input.topic,
          stance: input.stance,
          rawText: input.rawText ?? null,
          causalThesis: input.causalThesis ?? null,
          picks: rulePassed.map((p) => {
            const ctx = input.markets?.get(p.conditionId.toLowerCase());
            return {
              conditionId: p.conditionId,
              question: p.question,
              proposedSide: p.side,
              entryPrice: p.entryPrice,
              weightBps: p.weightBps,
              exposureType: p.exposureType ?? 'direct',
              expiryTs: p.expiryTs ?? ctx?.expiryTs ?? undefined,
              scoutRationale: p.rationale,
            };
          }),
        }),
        schema: CriticResponseSchema,
      });

      const decisionMap = new Map(llmAudit.decisions.map((d) => [d.conditionId.toLowerCase(), d]));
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
          const ctx = input.markets?.get(pick.conditionId.toLowerCase());
          const flippedSide = pick.side === 'YES' ? 'NO' : 'YES';
          const flippedPrice = ctx
            ? flippedSide === 'YES'
              ? ctx.yesPrice
              : ctx.noPrice
            : Number((1 - pick.entryPrice).toFixed(4));
          adjustedAny = true;
          ruleNotes.push(`Doomer flipped "${pick.question}" ${pick.side} -> ${flippedSide}: ${decision.reason}`);
          postLlm.push({
            ...pick,
            side: flippedSide,
            entryPrice: flippedPrice,
            weightBps: decision.adjustedWeightBps ?? pick.weightBps,
            rationale: `${pick.rationale} [Doomer flipped ${pick.side}->${flippedSide}: ${decision.reason}]`,
          });
          continue;
        }

        if (decision.adjustedWeightBps && Math.abs(decision.adjustedWeightBps - pick.weightBps) > 50) {
          adjustedAny = true;
        }
        postLlm.push({
          ...pick,
          weightBps: decision.adjustedWeightBps ?? pick.weightBps,
        });
      }

      // Guard against dropping every single leg if rulePassed had valid legs
      approvedPicks = postLlm.length > 0 ? postLlm : [rulePassed[0]];
      summary = llmAudit.summary.trim();
      counterTake = llmAudit.counterTake.trim();
    } catch (err) {
      console.warn('Doomer LLM audit failed, retaining rule-checked picks:', err);
      summary = 'Deterministic bounds and deduplication audit completed (LLM auditor fallback).';
    }
  } else {
    summary = 'All candidate picks failed deterministic price-bounds or duplicate checks.';
  }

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
    message: `Doomer verdict: ${verdict} (${approvedPicks.length} legs approved). Counter-take: "${counterTake}"`,
    metadata: {
      verdict,
      summary: fullSummary,
      counterTake,
      beforeCount: input.candidatePicks.length,
      afterCount: approvedPicks.length,
      rejectedConditionIds,
      approvedPicks: approvedPicks.map((p) => ({
        conditionId: p.conditionId,
        marketPda: p.marketPda ?? null,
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
    counterTake,
  };
}
