import {
  PROTOCOL_MIN_STAN_USD,
  STAN_SEED_FEE_USDC,
  expectedDailyLvr,
  fetchLpPositions,
  fetchMarkets,
  i80f48ToNumber,
  lpPositionPnl,
  marketState,
  poolValue,
  simulateLpDeposit,
  type MarketSourceType,
  type PrepareStanClaimResponse,
  type PrepareStanDepositResponse,
  type PrepareStanExitResponse,
  type SolMarketRecord,
  type StanFeeEventRecord,
  type StanLeaderboardEntry,
  type StanPoolCandidate,
  type StanPositionRecord,
  type StanRotationRecord,
  type StanTopicPreviewResponse,
  type StanTopicSummary,
  type ThesisLegBlueprint,
  type WalletAccountSummary,
} from '@doomorbloom/shared';
import { HttpError } from '../lib/auth.js';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { tryCallDecisions } from '../lib/decisions.js';
import {
  PM_AMM_HEAVY_COMPUTE_UNITS,
  buildSwapInstructionsForLeg,
  compileInstructionsToV0Tx,
  deriveLpPosition,
  safeBnToNumber,
  sendSignedV0TxWithLogs,
  toDevnetPmAmmMarket,
} from '../lib/pm-amm.js';
import {
  appendAgentLog,
  creditSolWalletBalance,
  ensureSolWalletAccount,
  finalizeSolWalletDebit,
  formatWalletAccountSummary,
  getActiveStanPositions,
  getRecentStanFeeEvents,
  getRecentStanRotations,
  getSolMarketsByTopic,
  getStanPositionsByWallet,
  getSupabaseClient,
  insertSolWalletTransaction,
  insertStanRotation,
  lockSolWalletBalance,
  markStanFeesClaimed,
  markStanPositionRotatedOut,
  markStanPositionsExited,
  refundSolWalletLocked,
  tagSolMarketTopic,
  upsertStanPosition,
} from '../lib/supabase.js';
import { isHumanReadableDevnetMarket, runScout } from './scout.js';
import type { WardenService } from './warden.js';

const MAX_TOPIC_POOLS = 3;
const STAN_ROTATE_MIN_SECS_LEFT = 6 * 3600; // Rotate open pools < 6h before LVR spike
const STAN_ROTATE_EXTREME_PRICE_LOW = 0.05;
const STAN_ROTATE_EXTREME_PRICE_HIGH = 0.95;
const STAN_TARGET_MIN_SECS_LEFT = 24 * 3600;
const STAN_ROTATION_RETRY_COOLDOWN_MS = 30 * 60 * 1000;
const stanRotationAttemptAt = new Map<string, number>();

export function getStanSeedFeeUsdc(): number {
  const raw = process.env.STAN_SEED_FEE_USDC?.trim();
  if (!raw) return STAN_SEED_FEE_USDC;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : STAN_SEED_FEE_USDC;
}

function allocateEvenMicros(totalUsd: number, count: number): number[] {
  const safeCount = Math.max(1, count);
  const totalMicro = Math.max(10_000, Math.round(totalUsd * 1_000_000));
  const base = Math.floor(totalMicro / safeCount);
  const out = new Array<number>(safeCount).fill(base);
  out[0] += totalMicro - base * safeCount;
  return out;
}

function normalizeTopicKey(topic: string): string {
  return topic.trim().toLowerCase();
}

function matchesTopicText(topic: string, text: string): boolean {
  const q = normalizeTopicKey(topic);
  if (!q) return false;
  const hay = text.toLowerCase();
  if (hay.includes(q)) return true;
  const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
  return tokens.length > 0 && tokens.every((t) => hay.includes(t));
}

function scorePoolForStanYield(params: {
  yesPrice: number;
  secondsLeft: number;
  lEffUsdc: number;
  hasDbTag: boolean;
}): number {
  // Peak score around 50/50 odds (two-way DOOM/BLOOM volume) and >= 24h runway
  const uncertaintyScore = Math.max(0, 1 - 2 * Math.abs(params.yesPrice - 0.5));
  const runwayScore = Math.min(1, params.secondsLeft / (7 * 86_400));
  const depthBonus = Math.min(0.4, params.lEffUsdc / 500);
  const tagBonus = params.hasDbTag ? 0.15 : 0;
  return uncertaintyScore * 2 + runwayScore + depthBonus + tagBonus;
}

interface TopicPoolSpec {
  conditionId: string;
  marketSlug: string;
  question: string;
  sourceType: MarketSourceType;
  yesPrice: number;
  marketIdHex: string;
  onchainMarketId: number | null;
  marketPda: string | null;
  creatorAuthority: string | null;
  pythFeedId: string | null;
  targetPrice: number | null;
  expiryTs: string;
  needsCreate: boolean;
  yieldScore: number;
}

async function discoverTopicPoolSpecs(params: {
  warden: WardenService;
  topic: string;
  excludeMarketPdas?: Set<string>;
  minSecondsLeft?: number;
  maxPools?: number;
}): Promise<TopicPoolSpec[]> {
  const minSecs = params.minSecondsLeft ?? 600;
  const maxPools = params.maxPools ?? MAX_TOPIC_POOLS;
  const exclude = params.excludeMarketPdas ?? new Set<string>();

  const [dbTopicMarkets, activeDevnet] = await Promise.all([
    getSolMarketsByTopic(params.topic).catch(() => [] as SolMarketRecord[]),
    params.warden.getActiveDevnetMarkets().catch(() => []),
  ]);

  const seenPdas = new Set<string>(exclude);
  const seenConditions = new Set<string>();
  const specs: TopicPoolSpec[] = [];
  const devnetByPda = new Map(activeDevnet.map((m) => [m.marketPda, m]));

  for (const row of dbTopicMarkets) {
    if (!row.market_pda || seenPdas.has(row.market_pda)) continue;
    const live = devnetByPda.get(row.market_pda);
    const secondsLeft = live
      ? live.secondsLeft
      : Math.floor((Date.parse(row.expiry_ts) - Date.now()) / 1000);
    if (!Number.isFinite(secondsLeft) || secondsLeft < minSecs) continue;

    const auth = live?.creatorAuthority ?? row.creator_authority ?? null;
    if (auth && !params.warden.evaluateAuthority(auth).allowed) continue;

    const yesPrice = live?.yesPrice ?? Number(row.yes_price ?? 0.5);
    seenPdas.add(row.market_pda);
    if (row.external_condition_id) seenConditions.add(row.external_condition_id);
    specs.push({
      conditionId: row.external_condition_id || row.market_pda,
      marketSlug: row.market_id_hex,
      question: live?.question || row.question,
      sourceType: row.source_type,
      yesPrice,
      marketIdHex: row.market_id_hex,
      onchainMarketId: live?.onchainMarketId ?? row.onchain_market_id ?? null,
      marketPda: row.market_pda,
      creatorAuthority: auth,
      pythFeedId: row.pyth_feed_id,
      targetPrice: row.target_price,
      expiryTs: live?.expiryIso ?? row.expiry_ts,
      needsCreate: false,
      yieldScore: scorePoolForStanYield({
        yesPrice,
        secondsLeft,
        lEffUsdc: live?.lEff ?? 0,
        hasDbTag: Boolean(row.topic),
      }),
    });
  }

  // Shared Doblo/Stan topic index: live Devnet pools already scored as relevant to this topic.
  const indexed = params.warden.topicIndex.getLiveMarkets(params.topic, { minRunwayMs: minSecs * 1000 });
  for (const m of indexed) {
    if (!m.marketPda || seenPdas.has(m.marketPda)) continue;
    const live = devnetByPda.get(m.marketPda);
    if (!live) continue;
    if (!params.warden.evaluateAuthority(live.creatorAuthority).allowed) continue;
    seenPdas.add(m.marketPda);
    seenConditions.add(m.conditionId);
    specs.push({
      conditionId: m.conditionId,
      marketSlug: live.marketIdHex,
      question: live.question,
      sourceType: m.sourceType,
      yesPrice: live.yesPrice,
      marketIdHex: live.marketIdHex,
      onchainMarketId: live.onchainMarketId,
      marketPda: live.marketPda,
      creatorAuthority: live.creatorAuthority,
      pythFeedId: null,
      targetPrice: null,
      expiryTs: live.expiryIso,
      needsCreate: false,
      yieldScore:
        scorePoolForStanYield({
          yesPrice: live.yesPrice,
          secondsLeft: live.secondsLeft,
          lEffUsdc: live.lEff,
          hasDbTag: false,
        }) + m.relevance * 0.5,
    });
  }

  for (const m of activeDevnet) {
    if (seenPdas.has(m.marketPda)) continue;
    if (m.secondsLeft < minSecs) continue;
    if (!matchesTopicText(params.topic, m.question)) continue;
    if (!params.warden.evaluateAuthority(m.creatorAuthority).allowed) continue;

    seenPdas.add(m.marketPda);
    specs.push({
      conditionId: m.marketPda,
      marketSlug: m.marketIdHex,
      question: m.question,
      sourceType: 'MIRRORED',
      yesPrice: m.yesPrice,
      marketIdHex: m.marketIdHex,
      onchainMarketId: m.onchainMarketId,
      marketPda: m.marketPda,
      creatorAuthority: m.creatorAuthority,
      pythFeedId: null,
      targetPrice: null,
      expiryTs: m.expiryIso,
      needsCreate: false,
      yieldScore: scorePoolForStanYield({
        yesPrice: m.yesPrice,
        secondsLeft: m.secondsLeft,
        lEffUsdc: m.lEff,
        hasDbTag: false,
      }),
    });
  }

  specs.sort((a, b) => b.yieldScore - a.yieldScore);

  // Semantic topic matching via OpenRouter decision model (Jev) before falling back to full Scout/DeepSeek
  if (specs.length < maxPools) {
    const semanticCandidates = activeDevnet
      .filter(
        (m) =>
          !seenPdas.has(m.marketPda) &&
          m.secondsLeft >= minSecs &&
          isHumanReadableDevnetMarket(m.question) &&
          params.warden.evaluateAuthority(m.creatorAuthority).allowed,
      )
      .slice(0, 30);

    if (semanticCandidates.length > 0) {
      const questions: Record<
        string,
        { type: 'noul'; instructions: string; criteria: { true: string; false: string } }
      > = {};
      semanticCandidates.forEach((_, idx) => {
        questions[`m_${idx}`] = {
          type: 'noul',
          instructions: `Is market [${idx}] relevant to "${params.topic}"?`,
          criteria: {
            true: 'Directly or closely tracks this topic, entity, or primary catalyst.',
            false: 'Unrelated subject.',
          },
        };
      });

      const decisionRes = await tryCallDecisions(
        {
          state: {
            topic: params.topic,
            markets: semanticCandidates.map((m, idx) => ({
              index: idx,
              question: m.question,
            })),
          },
          questions,
        },
        'stan_topic_match',
      );

      if (decisionRes) {
        const matched: Array<{ m: (typeof semanticCandidates)[number]; yieldScore: number; pYes: number }> = [];
        semanticCandidates.forEach((m, idx) => {
          const ans = decisionRes.answers[`m_${idx}`];
          if (ans?.type === 'noul' && ans.pYes >= 0.72) {
            matched.push({
              m,
              pYes: ans.pYes,
              yieldScore: scorePoolForStanYield({
                yesPrice: m.yesPrice,
                secondsLeft: m.secondsLeft,
                lEffUsdc: m.lEff,
                hasDbTag: false,
              }),
            });
          }
        });
        matched.sort((a, b) => b.pYes - a.pYes || b.yieldScore - a.yieldScore);
        for (const item of matched) {
          if (specs.length >= maxPools) break;
          if (seenPdas.has(item.m.marketPda)) continue;
          seenPdas.add(item.m.marketPda);
          specs.push({
            conditionId: item.m.marketPda,
            marketSlug: item.m.marketIdHex,
            question: item.m.question,
            sourceType: 'MIRRORED',
            yesPrice: item.m.yesPrice,
            marketIdHex: item.m.marketIdHex,
            onchainMarketId: item.m.onchainMarketId,
            marketPda: item.m.marketPda,
            creatorAuthority: item.m.creatorAuthority,
            pythFeedId: null,
            targetPrice: null,
            expiryTs: item.m.expiryIso,
            needsCreate: false,
            yieldScore: item.yieldScore,
          });
        }
        specs.sort((a, b) => b.yieldScore - a.yieldScore);
      }
    }
  }

  // Index off-chain matches (Polymarket / Kalshi) → lazily created pools, avoiding a full Scout LLM run.
  if (specs.length < maxPools) {
    const offchain = indexed
      .filter((m) => !m.marketPda && !seenConditions.has(m.conditionId))
      .map((m) => {
        const expiryIso = m.expiryTs ?? new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
        const secondsLeft = Math.floor((Date.parse(expiryIso) - Date.now()) / 1000);
        return { m, expiryIso, secondsLeft };
      })
      .filter((x) => Number.isFinite(x.secondsLeft) && x.secondsLeft >= minSecs)
      .map((x) => ({
        ...x,
        yieldScore:
          scorePoolForStanYield({
            yesPrice: x.m.yesPrice,
            secondsLeft: x.secondsLeft,
            lEffUsdc: 0,
            hasDbTag: false,
          }) + x.m.relevance * 0.5,
      }))
      .sort((a, b) => b.yieldScore - a.yieldScore);

    for (const { m, expiryIso, yieldScore } of offchain) {
      if (specs.length >= maxPools) break;
      seenConditions.add(m.conditionId);
      specs.push({
        conditionId: m.conditionId,
        marketSlug: m.marketSlug,
        question: m.question,
        sourceType: m.sourceType,
        yesPrice: m.yesPrice,
        marketIdHex: `draft:${m.conditionId.slice(0, 16)}`,
        onchainMarketId: null,
        marketPda: null,
        creatorAuthority: params.warden.getWardenPubkey(),
        pythFeedId: null,
        targetPrice: null,
        expiryTs: expiryIso,
        needsCreate: true,
        yieldScore,
      });
    }
  }

  if (specs.length < Math.min(2, maxPools)) {
    const wardenBal = await params.warden.getWardenBalances().catch(() => ({ sol: 0, usdc: 0 }));
    const canInitOnchain = wardenBal.sol >= 0.06;
    try {
      const scoutOut = await runScout({
        entryMode: 'quick',
        topic: params.topic,
        stance: 'bloom',
        devnetMarkets: activeDevnet,
        catalogMarkets: params.warden.topicCatalog.getCachedMarkets(),
        allowCustomMarkets: canInitOnchain,
        wardenAuthority: params.warden.getWardenPubkey(),
      });

      for (const pick of scoutOut.picks) {
        if (specs.length >= maxPools) break;
        if (pick.marketPda && seenPdas.has(pick.marketPda)) continue;
        if (seenConditions.has(pick.conditionId)) continue;

        const alreadyLive = Boolean(pick.marketPda);
        const yesPrice =
          pick.side === 'YES' ? pick.entryPrice : Math.max(0.02, Math.min(0.98, 1 - pick.entryPrice));
        if (pick.marketPda) seenPdas.add(pick.marketPda);
        seenConditions.add(pick.conditionId);

        const expiryIso =
          pick.expiryTs ?? new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
        const secondsLeft = Math.max(3600, Math.floor((Date.parse(expiryIso) - Date.now()) / 1000));
        if (secondsLeft < minSecs) continue;

        specs.push({
          conditionId: pick.conditionId,
          marketSlug: pick.marketSlug,
          question: pick.question,
          sourceType: pick.sourceType ?? 'MIRRORED',
          yesPrice,
          marketIdHex: pick.marketIdHex || `draft:${pick.conditionId.slice(0, 16)}`,
          onchainMarketId: pick.onchainMarketId ?? null,
          marketPda: pick.marketPda ?? null,
          creatorAuthority: pick.creatorAuthority ?? params.warden.getWardenPubkey(),
          pythFeedId: pick.pythFeedId ?? null,
          targetPrice: pick.targetPrice ?? null,
          expiryTs: expiryIso,
          needsCreate: !alreadyLive,
          yieldScore: scorePoolForStanYield({
            yesPrice,
            secondsLeft,
            lEffUsdc: pick.liquidity ?? 0,
            hasDbTag: false,
          }),
        });
      }
    } catch (err) {
      if (specs.length === 0) throw err;
    }
  }

  return specs.slice(0, maxPools);
}

/**
 * Executes a `Boomer`-signed depositLiquidity into a Devnet market and returns exact LP share delta.
 */
async function executeWardenDepositToPool(params: {
  warden: WardenService;
  marketPda: PublicKey;
  depositUsdc: number;
}): Promise<{ signature: string; deltaShares: number }> {
  const kp = params.warden.getWardenKeypair();
  if (!kp) throw new Error('WARDEN_KEYPAIR not configured for Autopilot deposit.');

  const depositMicro = Math.max(10_000, Math.round(params.depositUsdc * 1_000_000));
  const lpPda = deriveLpPosition(params.warden.readClient.programId, params.marketPda, kp.publicKey);
  const lpBefore = await params.warden.readClient.fetchLpPosition(params.marketPda, kp.publicKey).catch(() => null);
  const sharesBefore = lpBefore ? safeBnToNumber(lpBefore.shares, 0) : 0;

  const ix = await params.warden.readClient.ix.depositLiquidity({
    signer: kp.publicKey,
    market: params.marketPda,
    amount: depositMicro,
    collateralMint: params.warden.readClient.collateralMint,
  });

  const built = await compileInstructionsToV0Tx({
    connection: params.warden.connection,
    payer: kp.publicKey,
    instructions: [ix],
    computeUnitLimit: PM_AMM_HEAVY_COMPUTE_UNITS,
  });
  built.tx.sign([kp]);
  const sig = await sendSignedV0TxWithLogs(params.warden.connection, built.tx);
  await params.warden.waitForConfirmedTransaction(sig);

  const lpAfter = await params.warden.readClient.fetchLpPosition(params.marketPda, kp.publicKey).catch(() => null);
  const sharesAfter = lpAfter ? safeBnToNumber(lpAfter.shares, sharesBefore + depositMicro) : sharesBefore + depositMicro;
  const deltaShares = Math.max(1, sharesAfter - sharesBefore);

  // Sync sol_markets reserves
  const freshM = await params.warden.readClient.fetchMarket(params.marketPda).catch(() => null);
  if (freshM) {
    const decoded = toDevnetPmAmmMarket(params.warden.readClient, params.marketPda, freshM);
    const sb = getSupabaseClient();
    await sb
      .from('sol_markets')
      .update({
        yes_price: decoded.yesPrice,
        reserve_yes: decoded.reserveYes,
        reserve_no: decoded.reserveNo,
        liquidity_l0: decoded.lZero,
        updated_at: new Date().toISOString(),
      })
      .eq('market_pda', decoded.marketPda);
  }

  void lpPda;
  return { signature: sig, deltaShares };
}

/**
 * Executes a `Boomer`-signed withdrawLiquidity + redeemPair + (claimWinnings | swap) -> clean mUSDC,
 * returning the exact USDC proceeds reclaimed on-chain.
 */
async function executeWardenWithdrawToUsdc(params: {
  warden: WardenService;
  marketPda: PublicKey;
  sharesToBurn: number;
}): Promise<{ signature: string; usdcReclaimed: number }> {
  const kp = params.warden.getWardenKeypair();
  if (!kp) throw new Error('WARDEN_KEYPAIR not configured for Autopilot withdraw.');

  const [m, lp] = await Promise.all([
    params.warden.readClient.fetchMarket(params.marketPda),
    params.warden.readClient.fetchLpPosition(params.marketPda, kp.publicKey),
  ]);
  if (!m) throw new Error(`Market ${params.marketPda.toBase58()} not found on Devnet.`);
  if (!lp) throw new Error(`Boomer LP position missing on ${params.marketPda.toBase58()}.`);

  const onchainShares = safeBnToNumber(lp.shares, 0);
  const burnShares = Math.min(Math.floor(params.sharesToBurn), onchainShares);
  if (burnShares <= 0) {
    return { signature: 'noop', usdcReclaimed: 0 };
  }

  const st = marketState(m);
  if (st.expired && !st.resolved) {
    throw new Error('Market is expired but awaiting resolution before withdrawal.');
  }

  const totalShares = safeBnToNumber(m.totalLpShares, burnShares);
  const pnl = lpPositionPnl(
    burnShares,
    totalShares,
    safeBnToNumber(lp.collateralDeposited, 0),
    st.price,
    st.lEff,
    i80f48ToNumber(m.cumYesPerShare),
    i80f48ToNumber(m.cumNoPerShare),
    i80f48ToNumber(lp.yesPerShareCheckpoint),
    i80f48ToNumber(lp.noPerShareCheckpoint),
    0,
    0,
    st.x,
    st.y,
  );

  const shareRatio = onchainShares > 0 ? burnShares / onchainShares : 0;
  const mintedYes = Math.max(0, Math.floor(pnl.totalYes + safeBnToNumber(lp.excessYes, 0) * shareRatio));
  const mintedNo = Math.max(0, Math.floor(pnl.totalNo + safeBnToNumber(lp.excessNo, 0) * shareRatio));
  const safePairs = Math.floor(Math.min(mintedYes, mintedNo) * 0.996);

  const yesMint = params.warden.readClient.yesMint(params.marketPda);
  const noMint = params.warden.readClient.noMint(params.marketPda);
  const ixs: TransactionInstruction[] = [];

  for (const mint of [m.collateralMint, yesMint, noMint]) {
    const ata = getAssociatedTokenAddressSync(
      mint,
      kp.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(
        kp.publicKey,
        ata,
        kp.publicKey,
        mint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
    );
  }

  const feeAtas = await params.warden.getMissingFeeAtaInstructions(kp.publicKey, [m.authority]);
  ixs.push(...feeAtas);

  // Burn exact shares (or full BN if burning all)
  const sharesArg =
    burnShares >= onchainShares ? lp.shares : Math.floor(burnShares);

  ixs.push(
    await params.warden.readClient.ix.withdrawLiquidity({
      signer: kp.publicKey,
      market: params.marketPda,
      sharesToBurn: sharesArg,
      collateralMint: m.collateralMint,
    }),
  );

  if (safePairs >= 100) {
    ixs.push(
      await params.warden.readClient.ix.redeemPair({
        signer: kp.publicKey,
        market: params.marketPda,
        amount: safePairs,
        collateralMint: m.collateralMint,
      }),
    );
  }

  const excessYes = Math.max(0, mintedYes - safePairs);
  const excessNo = Math.max(0, mintedNo - safePairs);

  if (st.resolved && st.winner) {
    const winAmt = st.winner === 'yes' ? excessYes : excessNo;
    if (winAmt >= 100) {
      ixs.push(
        await params.warden.readClient.ix.claimWinnings({
          signer: kp.publicKey,
          market: params.marketPda,
          collateralMint: m.collateralMint,
          amount: Math.floor(winAmt * 0.995),
        }),
      );
    }
  } else if (!st.expired) {
    const sellYes = excessYes >= excessNo;
    const excessMicro = Math.floor((sellYes ? excessYes : excessNo) * 0.994);
    if (excessMicro >= 1_000) {
      const direction = sellYes ? 'yesToUsdc' : 'noToUsdc';
      const remainingFrac = totalShares > 0 ? Math.max(0.05, (totalShares - burnShares) / totalShares) : 1;
      const approxOut = Math.floor(excessMicro * (sellYes ? st.price : 1 - st.price) * 0.98 * remainingFrac);
      const minOut = Math.max(1, Math.floor(approxOut * 0.9));
      const swapIxs = await buildSwapInstructionsForLeg({
        client: params.warden.readClient,
        signer: kp.publicKey,
        marketPda: params.marketPda,
        creatorAuthority: m.authority,
        direction,
        amountInMicro: excessMicro,
        minOutputMicro: minOut,
        includeOutcomeAtas: false,
      });
      ixs.push(...swapIxs);
    }
  }

  const built = await compileInstructionsToV0Tx({
    connection: params.warden.connection,
    payer: kp.publicKey,
    instructions: ixs,
    computeUnitLimit: PM_AMM_HEAVY_COMPUTE_UNITS,
  });
  built.tx.sign([kp]);
  const sig = await sendSignedV0TxWithLogs(params.warden.connection, built.tx);
  const tx = await params.warden.waitForConfirmedTransaction(sig);

  const usdcMintStr = m.collateralMint.toBase58();
  const wardenPubStr = kp.publicKey.toBase58();
  const preByIdx = new Map<number, number>();
  for (const pre of tx?.meta?.preTokenBalances ?? []) {
    if (pre.owner === wardenPubStr && pre.mint === usdcMintStr) {
      preByIdx.set(pre.accountIndex, Number(pre.uiTokenAmount.uiAmountString ?? 0));
    }
  }
  let usdcDelta = 0;
  for (const post of tx?.meta?.postTokenBalances ?? []) {
    if (post.owner === wardenPubStr && post.mint === usdcMintStr) {
      const before = preByIdx.get(post.accountIndex) ?? 0;
      const after = Number(post.uiTokenAmount.uiAmountString ?? 0);
      usdcDelta += Math.max(0, after - before);
    }
  }

  return {
    signature: sig,
    usdcReclaimed: Number((usdcDelta > 0 ? usdcDelta : pnl.currentValue / 1_000_000).toFixed(6)),
  };
}

export async function previewStanTopic(params: {
  warden: WardenService;
  topic: string;
  amountUsd: number;
}): Promise<StanTopicPreviewResponse> {
  const topic = params.topic.trim();
  const amountUsd = Math.max(PROTOCOL_MIN_STAN_USD, params.amountUsd);
  const specs = await discoverTopicPoolSpecs({ warden: params.warden, topic });

  if (specs.length === 0) {
    throw new Error(`No markets could be discovered for topic "${topic}".`);
  }

  const existingPdas = specs.filter((s) => Boolean(s.marketPda)).map((s) => new PublicKey(s.marketPda!));
  const fetchedAccounts = existingPdas.length
    ? await fetchMarkets(params.warden.readClient, existingPdas).catch(() => [])
    : [];
  const accountByPda = new Map<string, NonNullable<(typeof fetchedAccounts)[number]>>();
  existingPdas.forEach((pda, idx) => {
    const acct = fetchedAccounts[idx];
    if (acct) accountByPda.set(pda.toBase58(), acct);
  });

  const allocMicros = allocateEvenMicros(amountUsd, specs.length);
  const nowSecs = Math.floor(Date.now() / 1000);

  const pools: StanPoolCandidate[] = specs.map((spec, idx) => {
    const allocUsdc = allocMicros[idx] / 1_000_000;
    const acct = spec.marketPda ? accountByPda.get(spec.marketPda) : undefined;
    if (acct) {
      const st = marketState(acct, nowSecs);
      const totalShares = safeBnToNumber(acct.totalLpShares, 0);
      const lZero = i80f48ToNumber(acct.lZero);
      const pv = st.lEff > 0 ? poolValue(st.price, st.lEff) : 0;
      const sim = simulateLpDeposit(
        allocMicros[idx],
        st.price,
        st.lEff,
        totalShares,
        st.secondsLeft,
        lZero,
      );
      const dailyLvr =
        st.secondsLeft > 0 && st.lEff > 0
          ? expectedDailyLvr(st.price, st.lEff, st.secondsLeft) * (sim.poolSharePct / 100)
          : sim.estDailyYield;

      return {
        marketIdHex: spec.marketIdHex,
        marketPda: spec.marketPda,
        onchainMarketId: spec.onchainMarketId,
        conditionId: spec.conditionId,
        question: spec.question,
        sourceType: spec.sourceType,
        yesPrice: st.price,
        lEff: st.lEff / 1_000_000,
        poolValueUsdc: pv / 1_000_000,
        allocatedUsdc: allocUsdc,
        estimatedNewShares: sim.newShares,
        estimatedPoolSharePct: sim.poolSharePct,
        estDailyLvrUsdc: dailyLvr / 1_000_000,
        expiryTs: spec.expiryTs,
        needsCreate: false,
        creatorAuthority: spec.creatorAuthority,
      };
    }

    const expiryMs = Date.parse(spec.expiryTs);
    const remainingDays = Math.max(
      1,
      Number.isFinite(expiryMs) ? (expiryMs - Date.now()) / 86_400_000 : 7,
    );
    return {
      marketIdHex: spec.marketIdHex,
      marketPda: spec.marketPda,
      onchainMarketId: spec.onchainMarketId,
      conditionId: spec.conditionId,
      question: spec.question,
      sourceType: spec.sourceType,
      yesPrice: spec.yesPrice,
      lEff: 0,
      poolValueUsdc: 0,
      allocatedUsdc: allocUsdc,
      estimatedNewShares: allocMicros[idx],
      estimatedPoolSharePct: 100,
      estDailyLvrUsdc: allocUsdc / (2 * remainingDays),
      expiryTs: spec.expiryTs,
      needsCreate: true,
      creatorAuthority: spec.creatorAuthority,
    };
  });

  const poolsToCreate = pools.filter((p) => p.needsCreate).length;
  const seedFeeUsdc = poolsToCreate > 0 ? getStanSeedFeeUsdc() : 0;
  const avgShare =
    pools.reduce((acc, p) => acc + p.estimatedPoolSharePct, 0) / Math.max(1, pools.length);
  const totalLvr = pools.reduce((acc, p) => acc + p.estDailyLvrUsdc, 0);

  return {
    topic,
    seedFeeUsdc,
    existingLivePools: pools.length - poolsToCreate,
    poolsToCreate,
    pools,
    totalAllocatedUsdc: amountUsd,
    avgEstimatedPoolSharePct: Number(avgShare.toFixed(2)),
    totalDailyLvrUsdc: Number(totalLvr.toFixed(4)),
  };
}

/**
 * Autopilot-only 1-click deposit prepare:
 * User sends mUSDC (+ optional seedFeeUsdc) to Boomer's Stan Vault in 1 Phantom tx;
 * on confirm, Boomer immediately deploys into the topic's top pools & auto-rotates on expiry/low-LVR.
 */
export async function prepareStanDepositTx(params: {
  warden: WardenService;
  topic: string;
  userAddress: string;
  amountUsd: number;
}): Promise<PrepareStanDepositResponse> {
  const topic = params.topic.trim();
  const userPubkey = new PublicKey(params.userAddress);
  const amountUsd = Math.max(PROTOCOL_MIN_STAN_USD, params.amountUsd);
  const wardenPubkeyStr = params.warden.getWardenPubkey();
  if (!wardenPubkeyStr || !params.warden.getWardenKeypair()) {
    throw new Error('Boomer Autopilot Vault (WARDEN_KEYPAIR) is not configured on backend.');
  }
  const wardenPubkey = new PublicKey(wardenPubkeyStr);

  const preview = await previewStanTopic({ warden: params.warden, topic, amountUsd });
  const totalTransferMicro = Math.round((amountUsd + preview.seedFeeUsdc) * 1_000_000);
  const mint = params.warden.readClient.collateralMint;

  const userAta = getAssociatedTokenAddressSync(
    mint,
    userPubkey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  const vaultAta = getAssociatedTokenAddressSync(
    mint,
    wardenPubkey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );

  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(
      userPubkey,
      vaultAta,
      wardenPubkey,
      mint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createTransferInstruction(
      userAta,
      vaultAta,
      userPubkey,
      BigInt(totalTransferMicro),
      [],
      TOKEN_PROGRAM_ID,
    ),
  ];

  const built = await compileInstructionsToV0Tx({
    connection: params.warden.connection,
    payer: userPubkey,
    instructions: ixs,
    computeUnitLimit: 120_000,
  });

  let simulationOk = false;
  let simulationWarning: string | null = null;
  try {
    const sim = await params.warden.connection.simulateTransaction(built.tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    if (sim.value.err) {
      simulationWarning = `Preflight note: ${JSON.stringify(sim.value.err)} (check Devnet mUSDC & SOL balance).`;
    } else {
      simulationOk = true;
    }
  } catch (err) {
    simulationWarning = `Preflight skipped: ${err instanceof Error ? err.message : String(err)}`;
  }

  const serialized = Buffer.from(built.tx.serialize()).toString('base64');

  return {
    topic,
    userAddress: params.userAddress,
    managementMode: 'autopilot',
    vaultAddress: wardenPubkeyStr,
    amountUsd,
    seedFeeUsdc: preview.seedFeeUsdc,
    serializedTx: serialized,
    serializedTxs: [serialized],
    recentBlockhash: built.recentBlockhash,
    lookupTableAddress: null,
    pools: preview.pools,
    simulationOk,
    simulationWarning,
  };
}

export async function confirmStanDeposit(params: {
  warden: WardenService;
  signature: string;
  userAddress: string;
  topic: string;
  amountUsd: number;
  pools: StanPoolCandidate[];
}): Promise<{ positions: StanPositionRecord[]; vaultTxSigs: string[] }> {
  const kp = params.warden.getWardenKeypair();
  if (!kp) throw new Error('WARDEN_KEYPAIR is required for Autopilot deployment.');

  const tx = await params.warden.waitForConfirmedTransaction(params.signature);
  const usdcMintStr = params.warden.readClient.collateralMint.toBase58();
  const wardenPubStr = kp.publicKey.toBase58();

  const preByIdx = new Map<number, number>();
  for (const pre of tx?.meta?.preTokenBalances ?? []) {
    if (pre.owner === wardenPubStr && pre.mint === usdcMintStr) {
      preByIdx.set(pre.accountIndex, Number(pre.uiTokenAmount.uiAmountString ?? 0));
    }
  }
  let receivedUsdc = 0;
  for (const post of tx?.meta?.postTokenBalances ?? []) {
    if (post.owner === wardenPubStr && post.mint === usdcMintStr) {
      const before = preByIdx.get(post.accountIndex) ?? 0;
      const after = Number(post.uiTokenAmount.uiAmountString ?? 0);
      receivedUsdc += Math.max(0, after - before);
    }
  }
  const deployBudgetUsdc = receivedUsdc > 0 ? Math.min(params.amountUsd, receivedUsdc) : params.amountUsd;

  const blueprintLegs: ThesisLegBlueprint[] = params.pools.map((s) => ({
    conditionId: s.conditionId,
    marketSlug: s.marketIdHex,
    question: s.question,
    side: 'YES',
    entryPrice: s.yesPrice,
    weightBps: Math.floor(10_000 / Math.max(1, params.pools.length)),
    rationale: `Autopilot Stan LP for ${params.topic}`,
    sourceType: s.sourceType,
    marketIdHex: s.marketIdHex,
    onchainMarketId: s.onchainMarketId,
    marketPda: s.marketPda,
    creatorAuthority: s.creatorAuthority,
    expiryTs: s.expiryTs,
  }));

  const ensured = await params.warden.ensurePoolsForLegs({
    legs: blueprintLegs,
    topic: params.topic,
    seedZeroLiquidity: true,
  });

  const allocMicros = allocateEvenMicros(deployBudgetUsdc, ensured.length);
  const saved: StanPositionRecord[] = [];
  const vaultTxSigs: string[] = [];

  for (let i = 0; i < ensured.length; i++) {
    const item = ensured[i];
    const marketPda = new PublicKey(item.blueprint.marketPda!);
    const allocUsdc = allocMicros[i] / 1_000_000;
    const dep = await executeWardenDepositToPool({
      warden: params.warden,
      marketPda,
      depositUsdc: allocUsdc,
    });
    vaultTxSigs.push(dep.signature);

    const lpPda = deriveLpPosition(params.warden.readClient.programId, marketPda, kp.publicKey).toBase58();
    await tagSolMarketTopic(marketPda.toBase58(), params.topic);

    const row = await upsertStanPosition({
      wallet_address: params.userAddress,
      topic: params.topic,
      market_id_hex: item.marketRecord.market_id_hex,
      market_pda: marketPda.toBase58(),
      question: item.marketRecord.question,
      lp_pda: lpPda,
      lp_shares: dep.deltaShares,
      share_mode: 'increment',
      added_deposited_usdc: allocUsdc,
      is_seeder: Boolean(item.needsLiquiditySeed),
      management_mode: 'autopilot',
      lp_owner_address: wardenPubStr,
      deposit_tx_sig: params.signature,
    });
    saved.push(row);
  }

  await appendAgentLog({
    agentRole: 'warden',
    eventType: 'stan_deposit',
    message: `Boomer Autopilot deployed $${deployBudgetUsdc.toFixed(2)} mUSDC across ${
      saved.length
    } "${params.topic}" pm-AMM pools for Stan ${params.userAddress.slice(0, 6)}...`,
    txHash: vaultTxSigs[0] ?? params.signature,
    metadata: {
      topic: params.topic,
      walletAddress: params.userAddress,
      deployBudgetUsdc,
      poolCount: saved.length,
      vaultTxSigs,
    },
  });

  return { positions: saved, vaultTxSigs };
}

/**
 * 1-click Stan deposit funded from the user's Doblo deposited mUSDC balance.
 */
export async function executeStanDepositFromBalance(params: {
  warden: WardenService;
  topic: string;
  userAddress: string;
  amountUsd: number;
}): Promise<{
  positions: StanPositionRecord[];
  vaultTxSigs: string[];
  account: WalletAccountSummary;
}> {
  const kp = params.warden.getWardenKeypair();
  if (!kp) {
    throw new HttpError(500, 'Boomer Autopilot Vault (WARDEN_KEYPAIR) is not configured on backend.');
  }

  const topic = params.topic.trim();
  const amountUsd = Math.max(PROTOCOL_MIN_STAN_USD, params.amountUsd);
  const preview = await previewStanTopic({ warden: params.warden, topic, amountUsd });
  const seedFeeMicro = Math.round(preview.seedFeeUsdc * 1_000_000);
  const totalUsd = Number((amountUsd + preview.seedFeeUsdc).toFixed(6));
  const totalMicro = Math.round(totalUsd * 1_000_000);

  const wardenBal = await params.warden.getWardenBalances();
  if (wardenBal.usdc < totalUsd) {
    throw new HttpError(
      503,
      `Doblo vault mUSDC balance (${wardenBal.usdc.toFixed(2)}) is below $${totalUsd.toFixed(2)}.`,
    );
  }
  if (wardenBal.sol < 0.02) {
    throw new HttpError(503, 'Doblo vault SOL balance is too low to deploy Stan liquidity.');
  }

  await lockSolWalletBalance(params.userAddress, totalMicro, PROTOCOL_MIN_STAN_USD);
  let settledInLedger = false;

  try {
    const blueprintLegs: ThesisLegBlueprint[] = preview.pools.map((s) => ({
      conditionId: s.conditionId,
      marketSlug: s.marketIdHex,
      question: s.question,
      side: 'YES',
      entryPrice: s.yesPrice,
      weightBps: Math.floor(10_000 / Math.max(1, preview.pools.length)),
      rationale: `Autopilot Stan LP for ${topic}`,
      sourceType: s.sourceType,
      marketIdHex: s.marketIdHex,
      onchainMarketId: s.onchainMarketId,
      marketPda: s.marketPda,
      creatorAuthority: s.creatorAuthority,
      expiryTs: s.expiryTs,
    }));

    const ensured = await params.warden.ensurePoolsForLegs({
      legs: blueprintLegs,
      topic,
      seedZeroLiquidity: true,
    });

    const allocMicros = allocateEvenMicros(amountUsd, ensured.length);
    const saved: StanPositionRecord[] = [];
    const vaultTxSigs: string[] = [];
    const wardenPubStr = kp.publicKey.toBase58();
    let deployedBudgetMicro = 0;
    let firstPoolErr: string | null = null;

    for (let i = 0; i < ensured.length; i++) {
      const item = ensured[i];
      const marketPda = new PublicKey(item.blueprint.marketPda!);
      const allocMicro = allocMicros[i];
      const allocUsdc = allocMicro / 1_000_000;
      try {
        const dep = await executeWardenDepositToPool({
          warden: params.warden,
          marketPda,
          depositUsdc: allocUsdc,
        });
        vaultTxSigs.push(dep.signature);
        deployedBudgetMicro += allocMicro;

        const lpPda = deriveLpPosition(
          params.warden.readClient.programId,
          marketPda,
          kp.publicKey,
        ).toBase58();
        await tagSolMarketTopic(marketPda.toBase58(), topic);

        const row = await upsertStanPosition({
          wallet_address: params.userAddress,
          topic,
          market_id_hex: item.marketRecord.market_id_hex,
          market_pda: marketPda.toBase58(),
          question: item.marketRecord.question,
          lp_pda: lpPda,
          lp_shares: dep.deltaShares,
          share_mode: 'increment',
          added_deposited_usdc: allocUsdc,
          is_seeder: Boolean(item.needsLiquiditySeed),
          management_mode: 'autopilot',
          lp_owner_address: wardenPubStr,
          deposit_tx_sig: dep.signature,
        });
        saved.push(row);
      } catch (poolErr) {
        if (!firstPoolErr) {
          firstPoolErr = poolErr instanceof Error ? poolErr.message : String(poolErr);
        }
      }
    }

    if (saved.length === 0) {
      await refundSolWalletLocked(params.userAddress, totalMicro);
      settledInLedger = true;
      await insertSolWalletTransaction({
        user_address: params.userAddress,
        type: 'bet_refund',
        usdc_amount_raw: totalMicro,
        usd_amount: totalMicro / 1_000_000,
        status: 'refunded',
        metadata: { source: 'stan_deposit_failed_refund', topic, error: firstPoolErr },
      }).catch(() => undefined);
      throw new HttpError(400, firstPoolErr || `Failed deploying Stan liquidity for "${topic}".`);
    }

    const totalDebitedMicro = Math.min(totalMicro, deployedBudgetMicro + seedFeeMicro);
    const unspentMicro = Math.max(0, totalMicro - totalDebitedMicro);
    let accountRow = await finalizeSolWalletDebit(params.userAddress, totalDebitedMicro);
    if (unspentMicro > 0) {
      accountRow = await refundSolWalletLocked(params.userAddress, unspentMicro);
    }
    settledInLedger = true;

    const deployedUsd = Number((deployedBudgetMicro / 1_000_000).toFixed(6));
    const totalDebitedUsd = Number((totalDebitedMicro / 1_000_000).toFixed(6));
    const primarySig = vaultTxSigs[0] ?? `stan:${Date.now()}`;

    await insertSolWalletTransaction({
      user_address: params.userAddress,
      type: 'bet_debit',
      token_address: params.warden.readClient.collateralMint.toBase58(),
      token_symbol: 'USDC',
      usdc_amount_raw: totalDebitedMicro,
      usd_amount: totalDebitedUsd,
      tx_hash: vaultTxSigs[0] ?? null,
      status: 'completed',
      metadata: {
        source: 'stan_deposit',
        topic,
        poolCount: saved.length,
        vaultTxSigs,
      },
    }).catch(() => undefined);

    await appendAgentLog({
      agentRole: 'warden',
      eventType: 'stan_deposit',
      message: `Boomer Autopilot deployed $${deployedUsd.toFixed(2)} mUSDC from Doblo balance across ${
        saved.length
      } "${topic}" pm-AMM pools for Stan ${params.userAddress.slice(0, 6)}...`,
      txHash: primarySig,
      metadata: {
        topic,
        walletAddress: params.userAddress,
        deployBudgetUsdc: deployedUsd,
        poolCount: saved.length,
        vaultTxSigs,
      },
    });

    return {
      positions: saved,
      vaultTxSigs,
      account: formatWalletAccountSummary(accountRow),
    };
  } catch (err) {
    if (!settledInLedger) {
      await refundSolWalletLocked(params.userAddress, totalMicro).catch((refundErr) => {
        console.error('CRITICAL: Failed refunding locked Stan deposit:', refundErr);
      });
    }
    throw err;
  }
}

export async function prepareStanClaim(params: {
  topic: string;
  userAddress: string;
}): Promise<PrepareStanClaimResponse> {
  const active = await getActiveStanPositions({
    walletAddress: params.userAddress,
    topic: params.topic,
  });
  if (active.length === 0) {
    throw new Error(`No active Stan positions found for topic "${params.topic}".`);
  }

  const claimableFeeUsdc = active.reduce(
    (acc, p) => acc + Math.max(0, Number(p.accrued_fee_usdc) - Number(p.claimed_fee_usdc)),
    0,
  );

  return {
    topic: params.topic,
    userAddress: params.userAddress,
    positionIds: active.map((p) => p.id),
    claimableFeeUsdc: Number(claimableFeeUsdc.toFixed(6)),
    hasResidualsTx: false,
    serializedTx: null,
    recentBlockhash: null,
    simulationOk: true,
    simulationWarning: null,
  };
}

export async function confirmStanClaim(params: {
  warden: WardenService;
  topic: string;
  userAddress: string;
  positionIds: string[];
}): Promise<{
  claimedFeeUsdc: number;
  feeTxSig: string | null;
  creditedToBalance: boolean;
  positions: StanPositionRecord[];
  account: WalletAccountSummary;
}> {
  const active = await getActiveStanPositions({
    walletAddress: params.userAddress,
    topic: params.topic,
  });
  const targetRows =
    params.positionIds.length > 0
      ? active.filter((p) => params.positionIds.includes(p.id))
      : active;

  const claimable = targetRows.reduce(
    (acc, p) => acc + Math.max(0, Number(p.accrued_fee_usdc) - Number(p.claimed_fee_usdc)),
    0,
  );

  const claimMicro = Math.floor(claimable * 1_000_000);
  let accountRow = await ensureSolWalletAccount(params.userAddress);
  if (claimMicro > 0) {
    accountRow = await creditSolWalletBalance(params.userAddress, claimMicro);
    await insertSolWalletTransaction({
      user_address: params.userAddress,
      type: 'winnings_credit',
      token_address: params.warden.readClient.collateralMint.toBase58(),
      token_symbol: 'USDC',
      usdc_amount_raw: claimMicro,
      usd_amount: claimable,
      status: 'completed',
      metadata: { source: 'stan_claim', topic: params.topic },
    }).catch(() => undefined);
  }

  const updated = await markStanFeesClaimed(
    targetRows.map((p) => p.id),
    'balance_credit',
  );

  await appendAgentLog({
    agentRole: 'warden',
    eventType: 'stan_claim',
    message: `Boomer credited ${claimable.toFixed(4)} mUSDC Stan fees for "${params.topic}" to ${params.userAddress.slice(0, 6)}... Doblo balance.`,
    txHash: null,
    metadata: {
      topic: params.topic,
      walletAddress: params.userAddress,
      claimedFeeUsdc: claimable,
      creditedToBalance: true,
    },
  });

  return {
    claimedFeeUsdc: Number(claimable.toFixed(6)),
    feeTxSig: null,
    creditedToBalance: true,
    positions: updated,
    account: formatWalletAccountSummary(accountRow),
  };
}

export async function prepareStanExitTx(params: {
  warden: WardenService;
  topic: string;
  userAddress: string;
}): Promise<PrepareStanExitResponse> {
  const active = await getActiveStanPositions({
    walletAddress: params.userAddress,
    topic: params.topic,
  });
  if (active.length === 0) {
    throw new Error(`No active Stan positions found for topic "${params.topic}".`);
  }

  const mPdas = active.map((p) => new PublicKey(p.market_pda));
  const lPdas = active.map((p) => new PublicKey(p.lp_pda));
  const [mAccts, lAccts] = await Promise.all([
    fetchMarkets(params.warden.readClient, mPdas).catch(() => []),
    fetchLpPositions(params.warden.readClient, lPdas).catch(() => []),
  ]);

  let estUsdc = 0;
  const nowSecs = Math.floor(Date.now() / 1000);
  for (let i = 0; i < active.length; i++) {
    const pos = active[i];
    const m = mAccts[i];
    const lp = lAccts[i];
    if (m && lp) {
      const st = marketState(m, nowSecs);
      const totalShares = safeBnToNumber(m.totalLpShares, pos.lp_shares);
      const pnl = lpPositionPnl(
        pos.lp_shares,
        totalShares,
        pos.deposited_usdc * 1_000_000,
        st.price,
        st.lEff,
        i80f48ToNumber(m.cumYesPerShare),
        i80f48ToNumber(m.cumNoPerShare),
        i80f48ToNumber(lp.yesPerShareCheckpoint),
        i80f48ToNumber(lp.noPerShareCheckpoint),
        0,
        0,
        st.x,
        st.y,
      );
      estUsdc += pnl.currentValue / 1_000_000;
    } else {
      estUsdc += Number(pos.deposited_usdc);
    }
  }

  const accruedFeeUsdc = active.reduce(
    (acc, p) => acc + Math.max(0, Number(p.accrued_fee_usdc) - Number(p.claimed_fee_usdc)),
    0,
  );

  return {
    topic: params.topic,
    userAddress: params.userAddress,
    managementMode: 'autopilot',
    requiresUserSignature: false,
    positionIds: active.map((p) => p.id),
    estimatedUsdcOut: Number(estUsdc.toFixed(4)),
    minUsdcOut: Number((estUsdc * 0.95).toFixed(4)),
    accruedFeeUsdc: Number(accruedFeeUsdc.toFixed(6)),
    serializedTx: null,
    serializedTxs: [],
    recentBlockhash: null,
    lookupTableAddress: null,
    simulationOk: true,
    simulationWarning: null,
  };
}

export async function confirmStanExit(params: {
  warden: WardenService;
  userAddress: string;
  topic: string;
  positionIds?: string[];
}): Promise<{
  exitedUsdc: number;
  paidFeeUsdc: number;
  payoutTxSig: string | null;
  creditedToBalance: boolean;
  positions: StanPositionRecord[];
  account: WalletAccountSummary;
}> {
  const active = await getActiveStanPositions({
    walletAddress: params.userAddress,
    topic: params.topic,
  });
  const targets =
    params.positionIds && params.positionIds.length > 0
      ? active.filter((p) => params.positionIds!.includes(p.id))
      : active;

  if (targets.length === 0) {
    throw new Error(`No active Stan positions found to exit for "${params.topic}".`);
  }

  let totalReclaimedUsdc = 0;
  const withdrawSigs: string[] = [];

  for (const pos of targets) {
    if (pos.lp_shares <= 0) continue;
    const mPda = new PublicKey(pos.market_pda);
    const m = await params.warden.readClient.fetchMarket(mPda).catch(() => null);
    if (m) {
      const st = marketState(m);
      if (st.expired && !st.resolved) {
        await params.warden.autoSettleExpiredMarkets().catch(() => undefined);
      }
    }
    const w = await executeWardenWithdrawToUsdc({
      warden: params.warden,
      marketPda: mPda,
      sharesToBurn: pos.lp_shares,
    });
    totalReclaimedUsdc += w.usdcReclaimed;
    withdrawSigs.push(w.signature);
  }

  const unclaimedFee = targets.reduce(
    (acc, p) => acc + Math.max(0, Number(p.accrued_fee_usdc) - Number(p.claimed_fee_usdc)),
    0,
  );
  const totalPayout = Number((totalReclaimedUsdc + unclaimedFee).toFixed(6));
  const payoutMicro = Math.floor(totalPayout * 1_000_000);
  const primaryWithdrawSig = withdrawSigs[0] ?? null;

  let accountRow = await ensureSolWalletAccount(params.userAddress);
  if (payoutMicro > 0) {
    accountRow = await creditSolWalletBalance(params.userAddress, payoutMicro);
    await insertSolWalletTransaction({
      user_address: params.userAddress,
      type: 'winnings_credit',
      token_address: params.warden.readClient.collateralMint.toBase58(),
      token_symbol: 'USDC',
      usdc_amount_raw: payoutMicro,
      usd_amount: totalPayout,
      credit_tx_hash: primaryWithdrawSig,
      status: 'completed',
      metadata: {
        source: 'stan_exit',
        topic: params.topic,
        exitedUsdc: totalReclaimedUsdc,
        paidFeeUsdc: unclaimedFee,
      },
    }).catch(() => undefined);
  }

  const updated = await markStanPositionsExited({
    positionIds: targets.map((p) => p.id),
    exitTxSig: primaryWithdrawSig ?? 'exited',
    totalExitedUsdc: totalReclaimedUsdc,
    feeTxSig: 'balance_credit',
  });

  await appendAgentLog({
    agentRole: 'warden',
    eventType: 'stan_exit',
    message: `Boomer Autopilot exited "${params.topic}" -> ${totalReclaimedUsdc.toFixed(
      2,
    )} mUSDC + ${unclaimedFee.toFixed(4)} fees credited to ${params.userAddress.slice(0, 6)}... Doblo balance.`,
    txHash: primaryWithdrawSig,
    metadata: {
      topic: params.topic,
      walletAddress: params.userAddress,
      exitedUsdc: totalReclaimedUsdc,
      paidFeeUsdc: unclaimedFee,
      withdrawSigs,
      creditedToBalance: true,
    },
  });

  return {
    exitedUsdc: Number(totalReclaimedUsdc.toFixed(6)),
    paidFeeUsdc: Number(unclaimedFee.toFixed(6)),
    payoutTxSig: primaryWithdrawSig,
    creditedToBalance: true,
    positions: updated,
    account: formatWalletAccountSummary(accountRow),
  };
}

/**
 * Autonomous Boomer Rotation Engine:
 * Runs in the 60s background loop (and on-demand via POST /api/stan/rotate).
 * Checks all active Autopilot Stan positions for:
 *   1) Resolved / Expired pools -> settles if needed, withdraws 0%-fee collateral, auto-compounds fees,
 *      and deploys immediately into the highest-scoring active pool on the same topic.
 *   2) Pre-expiry dead-zone (< 6h remaining or odds <= 5% / >= 95%) -> rotates ONLY if a better
 *      high-runway pool exists on the same topic ("best outcome for user").
 */
export async function rotateStaleStanPositions(params: {
  warden: WardenService;
  topic?: string;
  walletAddress?: string;
  forceAll?: boolean;
}): Promise<{
  checkedPositions: number;
  rotatedGroups: number;
  rotatedUsdc: number;
  compoundedFeeUsdc: number;
  rotations: StanRotationRecord[];
}> {
  const kp = params.warden.getWardenKeypair();
  if (!kp) {
    return { checkedPositions: 0, rotatedGroups: 0, rotatedUsdc: 0, compoundedFeeUsdc: 0, rotations: [] };
  }

  const active = await getActiveStanPositions({
    topic: params.topic,
    walletAddress: params.walletAddress,
  });
  const autopilotRows = active.filter(
    (p) => (p.management_mode ?? 'autopilot') === 'autopilot' && p.lp_shares > 0,
  );
  if (autopilotRows.length === 0) {
    return { checkedPositions: 0, rotatedGroups: 0, rotatedUsdc: 0, compoundedFeeUsdc: 0, rotations: [] };
  }

  const uniquePdas = Array.from(new Set(autopilotRows.map((p) => p.market_pda))).map(
    (s) => new PublicKey(s),
  );
  const marketAccounts = await fetchMarkets(params.warden.readClient, uniquePdas).catch(() => []);
  const marketByPda = new Map<string, NonNullable<(typeof marketAccounts)[number]>>();
  uniquePdas.forEach((pda, idx) => {
    const acct = marketAccounts[idx];
    if (acct) marketByPda.set(pda.toBase58(), acct);
  });

  const nowSecs = Math.floor(Date.now() / 1000);
  const groups = new Map<
    string,
    {
      topic: string;
      fromMarketPda: string;
      reason: string;
      isEarlyOptimization: boolean;
      fromSecondsLeft: number;
      rows: StanPositionRecord[];
    }
  >();

  for (const row of autopilotRows) {
    const acct = marketByPda.get(row.market_pda);
    if (!acct) continue;
    const st = marketState(acct, nowSecs);

    let reason: string | null = null;
    let isEarlyOptimization = false;

    if (st.resolved) {
      reason = 'Market resolved — auto-rolling settled liquidity';
    } else if (st.expired) {
      // Try settling first so we can claim at 0% swap fee
      await params.warden.autoSettleExpiredMarkets().catch(() => undefined);
      const refreshed = await params.warden.readClient
        .fetchMarket(new PublicKey(row.market_pda))
        .catch(() => null);
      if (refreshed && marketState(refreshed, nowSecs).resolved) {
        reason = 'Expired market settled — auto-rolling liquidity';
      } else {
        continue;
      }
    } else if (st.secondsLeft < STAN_ROTATE_MIN_SECS_LEFT) {
      reason = 'Near expiry (<6h) — rotating ahead of LVR decay';
      isEarlyOptimization = true;
    } else if (
      st.price <= STAN_ROTATE_EXTREME_PRICE_LOW ||
      st.price >= STAN_ROTATE_EXTREME_PRICE_HIGH
    ) {
      reason = `Extreme odds (${Math.round(st.price * 100)}¢) — rotating to balanced uncertainty`;
      isEarlyOptimization = true;
    } else if (params.forceAll) {
      reason = 'Manual yield rebalance requested';
      isEarlyOptimization = true;
    }

    if (!reason) continue;

    const groupKey = `${normalizeTopicKey(row.topic)}::${row.market_pda}`;
    let grp = groups.get(groupKey);
    if (!grp) {
      grp = {
        topic: row.topic,
        fromMarketPda: row.market_pda,
        reason,
        isEarlyOptimization,
        fromSecondsLeft: st.secondsLeft,
        rows: [],
      };
      groups.set(groupKey, grp);
    }
    grp.rows.push(row);
  }

  let rotatedGroups = 0;
  let totalRotatedUsdc = 0;
  let totalCompoundedFeeUsdc = 0;
  const rotations: StanRotationRecord[] = [];

  const nowMs = Date.now();
  for (const [groupKey, grp] of groups.entries()) {
    if (!params.forceAll) {
      const lastAttempt = stanRotationAttemptAt.get(groupKey);
      if (lastAttempt && nowMs - lastAttempt < STAN_ROTATION_RETRY_COOLDOWN_MS) {
        continue;
      }
    }
    stanRotationAttemptAt.set(groupKey, nowMs);

    try {
      const exclude = new Set<string>([grp.fromMarketPda]);
      const candidates = await discoverTopicPoolSpecs({
        warden: params.warden,
        topic: grp.topic,
        excludeMarketPdas: exclude,
        minSecondsLeft: STAN_TARGET_MIN_SECS_LEFT,
        maxPools: 1,
      });

      if (candidates.length === 0) continue;
      const targetSpec = candidates[0];

      // For early pre-expiry rotations, require a genuinely stronger target (uncertainty sweet spot)
      if (
        grp.isEarlyOptimization &&
        !params.forceAll &&
        (targetSpec.yesPrice < 0.12 || targetSpec.yesPrice > 0.88)
      ) {
        continue;
      }

      const ensured = await params.warden.ensurePoolsForLegs({
        legs: [
          {
            conditionId: targetSpec.conditionId,
            marketSlug: targetSpec.marketSlug,
            question: targetSpec.question,
            side: 'YES',
            entryPrice: targetSpec.yesPrice,
            weightBps: 10_000,
            rationale: `Autopilot rotation target for ${grp.topic}`,
            sourceType: targetSpec.sourceType,
            marketIdHex: targetSpec.marketIdHex,
            onchainMarketId: targetSpec.onchainMarketId,
            marketPda: targetSpec.marketPda,
            creatorAuthority: targetSpec.creatorAuthority,
            pythFeedId: targetSpec.pythFeedId,
            targetPrice: targetSpec.targetPrice,
            expiryTs: targetSpec.expiryTs,
          },
        ],
        topic: grp.topic,
        seedZeroLiquidity: true,
      });

      if (ensured.length === 0 || !ensured[0].blueprint.marketPda) continue;
      const destMarket = ensured[0];
      const toMarketPda = new PublicKey(destMarket.blueprint.marketPda!);

      const totalBurnShares = grp.rows.reduce((acc, r) => acc + Number(r.lp_shares), 0);
      if (totalBurnShares <= 0) continue;

      // 1. Withdraw expired/stale LP to clean mUSDC
      const withdrawn = await executeWardenWithdrawToUsdc({
        warden: params.warden,
        marketPda: new PublicKey(grp.fromMarketPda),
        sharesToBurn: totalBurnShares,
      });

      // 2. Auto-compound any unclaimed 1% swap fees into the new deposit!
      const perRowUnclaimed = grp.rows.map((r) =>
        Math.max(0, Number(r.accrued_fee_usdc) - Number(r.claimed_fee_usdc)),
      );
      const groupUnclaimedFees = perRowUnclaimed.reduce((a, b) => a + b, 0);
      const totalDeployUsdc = Number((withdrawn.usdcReclaimed + groupUnclaimedFees).toFixed(6));
      if (totalDeployUsdc < 0.05) continue;

      // 3. Deposit compounded capital into the best replacement pool on the same topic
      const deposited = await executeWardenDepositToPool({
        warden: params.warden,
        marketPda: toMarketPda,
        depositUsdc: totalDeployUsdc,
      });

      const toLpPda = deriveLpPosition(
        params.warden.readClient.programId,
        toMarketPda,
        kp.publicKey,
      ).toBase58();

      // 4. Attribute new shares & compounded capital pro-rata across each user in the group
      for (let i = 0; i < grp.rows.length; i++) {
        const oldRow = grp.rows[i];
        const frac = Number(oldRow.lp_shares) / totalBurnShares;
        const userReclaimed = Number((withdrawn.usdcReclaimed * frac).toFixed(6));
        const userCompoundedFee = Number(perRowUnclaimed[i].toFixed(6));
        const userNewUsdc = Number((userReclaimed + userCompoundedFee).toFixed(6));
        const userNewShares = Math.max(1, Math.floor(deposited.deltaShares * frac));

        await markStanPositionRotatedOut({
          positionId: oldRow.id,
          txSig: withdrawn.signature,
          rotatedUsdc: userReclaimed,
        });

        await upsertStanPosition({
          wallet_address: oldRow.wallet_address,
          topic: grp.topic,
          market_id_hex: destMarket.marketRecord.market_id_hex,
          market_pda: toMarketPda.toBase58(),
          question: destMarket.marketRecord.question,
          lp_pda: toLpPda,
          lp_shares: userNewShares,
          share_mode: 'increment',
          added_deposited_usdc: userNewUsdc,
          is_seeder: Boolean(destMarket.needsLiquiditySeed),
          management_mode: 'autopilot',
          lp_owner_address: kp.publicKey.toBase58(),
          rotated_from_id: oldRow.id,
          rotation_count: (oldRow.rotation_count ?? 0) + 1,
          deposit_tx_sig: deposited.signature,
        });

        const rotRow = await insertStanRotation({
          wallet_address: oldRow.wallet_address,
          topic: grp.topic,
          from_market_pda: grp.fromMarketPda,
          from_question: oldRow.question,
          to_market_pda: toMarketPda.toBase58(),
          to_question: destMarket.marketRecord.question,
          rotated_usdc: userNewUsdc,
          reason:
            userCompoundedFee > 0
              ? `${grp.reason} (+$${userCompoundedFee.toFixed(4)} fees auto-compounded)`
              : grp.reason,
          tx_sig: deposited.signature,
        });
        if (rotRow) rotations.push(rotRow);
      }

      rotatedGroups += 1;
      totalRotatedUsdc += withdrawn.usdcReclaimed;
      totalCompoundedFeeUsdc += groupUnclaimedFees;

      await appendAgentLog({
        agentRole: 'warden',
        eventType: 'stan_rotate',
        message: `Boomer auto-rotated $${withdrawn.usdcReclaimed.toFixed(2)} + $${groupUnclaimedFees.toFixed(
          4,
        )} compounded fees in "${grp.topic}" -> "${destMarket.marketRecord.question}" (${grp.reason}).`,
        txHash: deposited.signature,
        metadata: {
          topic: grp.topic,
          fromMarketPda: grp.fromMarketPda,
          toMarketPda: toMarketPda.toBase58(),
          reclaimedUsdc: withdrawn.usdcReclaimed,
          compoundedFeeUsdc: groupUnclaimedFees,
          stanCount: grp.rows.length,
        },
      });
    } catch (err) {
      console.warn(`Boomer rotateStaleStanPositions skipped ${grp.fromMarketPda}:`, err);
    }
  }

  return {
    checkedPositions: autopilotRows.length,
    rotatedGroups,
    rotatedUsdc: Number(totalRotatedUsdc.toFixed(6)),
    compoundedFeeUsdc: Number(totalCompoundedFeeUsdc.toFixed(6)),
    rotations,
  };
}

export async function getStanOverview(params?: {
  warden?: WardenService;
  walletAddress?: string;
  topic?: string;
}): Promise<{
  seedFeeUsdc: number;
  positions: StanPositionRecord[];
  walletPositions: Array<
    StanPositionRecord & {
      liveValueUsdc: number;
      ifYesWinsUsdc: number;
      ifNoWinsUsdc: number;
      poolSharePct: number;
      yesPrice: number;
      secondsLeft: number;
      resolved: boolean;
    }
  >;
  topicSummaries: StanTopicSummary[];
  recentFeeEvents: StanFeeEventRecord[];
  recentRotations: StanRotationRecord[];
}> {
  const [allActive, walletRows, recentFeeEvents, recentRotations] = await Promise.all([
    getActiveStanPositions(params?.topic ? { topic: params.topic } : undefined),
    params?.walletAddress ? getStanPositionsByWallet(params.walletAddress) : Promise.resolve([]),
    getRecentStanFeeEvents(30),
    getRecentStanRotations(30),
  ]);

  const activeWalletRows = walletRows.filter((r) => r.status === 'ACTIVE');
  const enrichedWallet: Array<
    StanPositionRecord & {
      liveValueUsdc: number;
      ifYesWinsUsdc: number;
      ifNoWinsUsdc: number;
      poolSharePct: number;
      yesPrice: number;
      secondsLeft: number;
      resolved: boolean;
    }
  > = [];

  if (params?.warden && activeWalletRows.length > 0) {
    const mPdas = activeWalletRows.map((r) => new PublicKey(r.market_pda));
    const lPdas = activeWalletRows.map((r) => new PublicKey(r.lp_pda));
    const [mAccts, lAccts] = await Promise.all([
      fetchMarkets(params.warden.readClient, mPdas).catch(() => []),
      fetchLpPositions(params.warden.readClient, lPdas).catch(() => []),
    ]);
    const nowSecs = Math.floor(Date.now() / 1000);

    for (const r of walletRows) {
      if (r.status !== 'ACTIVE') {
        enrichedWallet.push({
          ...r,
          liveValueUsdc: Number(r.exited_usdc ?? 0),
          ifYesWinsUsdc: 0,
          ifNoWinsUsdc: 0,
          poolSharePct: 0,
          yesPrice: 0.5,
          secondsLeft: 0,
          resolved: false,
        });
        continue;
      }
      const activeIdx = activeWalletRows.findIndex((a) => a.id === r.id);
      const m = activeIdx >= 0 ? mAccts[activeIdx] : null;
      const lp = activeIdx >= 0 ? lAccts[activeIdx] : null;
      if (m && lp) {
        const st = marketState(m, nowSecs);
        const userShares = Number(r.lp_shares);
        const totalShares = safeBnToNumber(m.totalLpShares, userShares);
        const vaultShares = safeBnToNumber(lp.shares, userShares);
        const vaultShareRatio = vaultShares > 0 ? Math.min(1, userShares / vaultShares) : 0;
        const pnl = lpPositionPnl(
          userShares,
          totalShares,
          r.deposited_usdc * 1_000_000,
          st.price,
          st.lEff,
          i80f48ToNumber(m.cumYesPerShare),
          i80f48ToNumber(m.cumNoPerShare),
          i80f48ToNumber(lp.yesPerShareCheckpoint),
          i80f48ToNumber(lp.noPerShareCheckpoint),
          0,
          0,
          st.x,
          st.y,
        );
        const extraYes = safeBnToNumber(lp.excessYes, 0) * vaultShareRatio;
        const extraNo = safeBnToNumber(lp.excessNo, 0) * vaultShareRatio;
        const extraUsd = (extraYes * st.price + extraNo * (1 - st.price)) / 1_000_000;

        enrichedWallet.push({
          ...r,
          liveValueUsdc: Number((pnl.currentValue / 1_000_000 + extraUsd).toFixed(4)),
          ifYesWinsUsdc: Number(((pnl.ifYesWins + extraYes) / 1_000_000).toFixed(4)),
          ifNoWinsUsdc: Number(((pnl.ifNoWins + extraNo) / 1_000_000).toFixed(4)),
          poolSharePct: Number(pnl.poolSharePct.toFixed(2)),
          yesPrice: st.price,
          secondsLeft: st.secondsLeft,
          resolved: st.resolved,
        });
      } else {
        enrichedWallet.push({
          ...r,
          liveValueUsdc: Number(r.deposited_usdc),
          ifYesWinsUsdc: Number(r.deposited_usdc),
          ifNoWinsUsdc: Number(r.deposited_usdc),
          poolSharePct: 0,
          yesPrice: 0.5,
          secondsLeft: 0,
          resolved: false,
        });
      }
    }
  } else {
    for (const r of walletRows) {
      enrichedWallet.push({
        ...r,
        liveValueUsdc: r.status === 'ACTIVE' ? Number(r.deposited_usdc) : Number(r.exited_usdc ?? 0),
        ifYesWinsUsdc: Number(r.deposited_usdc),
        ifNoWinsUsdc: Number(r.deposited_usdc),
        poolSharePct: 0,
        yesPrice: 0.5,
        secondsLeft: 0,
        resolved: false,
      });
    }
  }

  const byTopic = new Map<
    string,
    {
      displayTopic: string;
      markets: Set<string>;
      wallets: Set<string>;
      totalDeposited: number;
      totalFees: number;
      byWallet: Map<string, StanLeaderboardEntry>;
    }
  >();

  for (const row of allActive) {
    const key = normalizeTopicKey(row.topic);
    let bucket = byTopic.get(key);
    if (!bucket) {
      bucket = {
        displayTopic: row.topic,
        markets: new Set<string>(),
        wallets: new Set<string>(),
        totalDeposited: 0,
        totalFees: 0,
        byWallet: new Map<string, StanLeaderboardEntry>(),
      };
      byTopic.set(key, bucket);
    }

    const dep = Number(row.deposited_usdc ?? 0);
    const accrued = Number(row.accrued_fee_usdc ?? 0);
    const claimed = Number(row.claimed_fee_usdc ?? 0);
    bucket.markets.add(row.market_pda);
    bucket.wallets.add(row.wallet_address);
    bucket.totalDeposited += dep;
    bucket.totalFees += accrued;

    const existing = bucket.byWallet.get(row.wallet_address);
    if (existing) {
      existing.depositedUsdc += dep;
      existing.accruedFeeUsdc += accrued;
      existing.claimedFeeUsdc += claimed;
      existing.poolCount += 1;
      existing.isSeeder = existing.isSeeder || row.is_seeder;
    } else {
      bucket.byWallet.set(row.wallet_address, {
        walletAddress: row.wallet_address,
        topic: bucket.displayTopic,
        depositedUsdc: dep,
        poolSharePct: 0,
        accruedFeeUsdc: accrued,
        claimedFeeUsdc: claimed,
        poolCount: 1,
        isSeeder: row.is_seeder,
      });
    }
  }

  const topicSummaries: StanTopicSummary[] = Array.from(byTopic.values())
    .map((bucket) => {
      const leaderboard = Array.from(bucket.byWallet.values())
        .map((entry) => ({
          ...entry,
          depositedUsdc: Number(entry.depositedUsdc.toFixed(4)),
          accruedFeeUsdc: Number(entry.accruedFeeUsdc.toFixed(6)),
          claimedFeeUsdc: Number(entry.claimedFeeUsdc.toFixed(6)),
          poolSharePct:
            bucket.totalDeposited > 0
              ? Number(((entry.depositedUsdc / bucket.totalDeposited) * 100).toFixed(2))
              : 0,
        }))
        .sort((a, b) => b.depositedUsdc - a.depositedUsdc);

      return {
        topic: bucket.displayTopic,
        stanCount: bucket.wallets.size,
        totalDepositedUsdc: Number(bucket.totalDeposited.toFixed(4)),
        totalFeesUsdc: Number(bucket.totalFees.toFixed(6)),
        poolCount: bucket.markets.size,
        leaderboard,
      };
    })
    .sort((a, b) => b.totalDepositedUsdc - a.totalDepositedUsdc);

  return {
    seedFeeUsdc: getStanSeedFeeUsdc(),
    positions: allActive,
    walletPositions: enrichedWallet,
    topicSummaries,
    recentFeeEvents,
    recentRotations,
  };
}
