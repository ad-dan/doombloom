import { randomUUID } from 'node:crypto';
import type { CriticVerdict, ThesisLegBlueprint, ThesisRecord } from '@doomorbloom/shared';
import { runCritic } from '../agents/critic.js';
import { runScout } from '../agents/scout.js';
import type { WardenService } from '../agents/warden.js';
import type { GammaMarket } from './polymarket.js';
import { upsertThesis } from './supabase.js';

export interface DraftPipelineInput {
  warden: WardenService;
  entryMode: 'tweet' | 'quick';
  rawText?: string;
  topic?: string;
  stance?: 'doom' | 'bloom';
  userAddress: string;
  isPublic: boolean;
  persistOpenThesis: boolean;
  onchainThesisId?: string;
  extraCatalogMarkets?: GammaMarket[];
}

export interface DraftPipelineOutput {
  thesis: ThesisRecord | null;
  topic: string;
  stance: 'doom' | 'bloom';
  causalNarrative: string;
  counterTake: string;
  verdict: CriticVerdict;
  summary: string;
  legs: ThesisLegBlueprint[];
}

/**
 * Runs Bloomer (`scout`) + Doomer (`critic`) to compile a conviction thesis into a
 * Polarity-audited prediction-market basket, optionally persisting an open draft in `sol_theses`.
 */
export async function runDraftPipeline(params: DraftPipelineInput): Promise<DraftPipelineOutput> {
  const { warden } = params;
  const [devnetMarkets, wardenBal, resolverReputations] = await Promise.all([
    warden.getActiveDevnetMarkets().catch(() => []),
    warden.getWardenBalances().catch(() => ({ sol: 0, usdc: 0, usdcRaw: 0n })),
    warden.ensureResolverReputationLoaded().catch(() => undefined),
  ]);

  const baseCatalog = warden.topicCatalog.getCachedMarkets();
  const mergedCatalog =
    params.extraCatalogMarkets && params.extraCatalogMarkets.length > 0
      ? (() => {
          const byCond = new Map<string, GammaMarket>();
          for (const m of params.extraCatalogMarkets) {
            byCond.set(m.conditionId.toLowerCase(), m);
          }
          for (const m of baseCatalog) {
            const k = m.conditionId.toLowerCase();
            if (!byCond.has(k)) byCond.set(k, m);
          }
          return Array.from(byCond.values());
        })()
      : baseCatalog;

  const allowCustomMarkets = wardenBal.sol >= 0.06 || wardenBal.usdc >= 10;
  const allowPythThresholds = wardenBal.usdc >= 10;
  const scoutOut = await runScout({
    entryMode: params.entryMode,
    rawText: params.rawText,
    topic: params.topic,
    stance: params.stance,
    devnetMarkets,
    catalogMarkets: mergedCatalog,
    allowCustomMarkets,
    allowPythThresholds,
    wardenAuthority: warden.getWardenPubkey(),
    resolverReputations,
  });

  const criticOut = await runCritic({
    topic: scoutOut.topic,
    stance: scoutOut.stance,
    rawText: params.rawText ?? null,
    causalThesis: scoutOut.causalNarrative,
    candidatePicks: scoutOut.picks,
    markets: scoutOut.candidatesByCondition,
    evaluateAuthority: (auth) => warden.evaluateAuthority(auth),
  });

  if (criticOut.verdict === 'REJECTED' || criticOut.approvedPicks.length === 0) {
    throw new Error(`Doomer rejected thesis: ${criticOut.summary}`);
  }

  const legs: ThesisLegBlueprint[] = criticOut.approvedPicks.map((p) => ({
    conditionId: p.conditionId,
    marketSlug: p.marketSlug,
    question: p.question,
    side: p.side,
    entryPrice: p.entryPrice,
    weightBps: p.weightBps,
    rationale: p.rationale,
    sourceType: p.sourceType ?? 'MIRRORED',
    marketIdHex: p.marketIdHex,
    onchainMarketId: p.onchainMarketId ?? null,
    marketPda: p.marketPda ?? null,
    yesMint: p.yesMint ?? null,
    noMint: p.noMint ?? null,
    creatorAuthority: p.creatorAuthority ?? null,
    resolverTrust: p.resolverTrust ?? null,
    pythFeedId: p.pythFeedId ?? null,
    targetPrice: p.targetPrice ?? null,
    expiryTs: p.expiryTs ?? null,
  }));

  const counterTake = criticOut.counterTake || '';
  const thesis = params.persistOpenThesis
    ? await upsertThesis({
        onchain_thesis_id: params.onchainThesisId ?? `draft:${randomUUID()}`,
        user_address: params.userAddress,
        topic: scoutOut.topic,
        stance: scoutOut.stance,
        entry_mode: params.entryMode,
        raw_text: params.rawText ?? null,
        is_public: params.isPublic,
        trade_action: 'ORIGINAL',
        counter_take: counterTake,
        legs_blueprint: legs,
        status: 'open',
      })
    : null;

  return {
    thesis,
    topic: scoutOut.topic,
    stance: scoutOut.stance,
    causalNarrative: scoutOut.causalNarrative,
    counterTake,
    verdict: criticOut.verdict,
    summary: criticOut.summary,
    legs,
  };
}
