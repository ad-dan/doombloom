import type {
  ExecuteTradeResponse,
  PositionRecord,
  PrepareTradeResponse,
  ScoutMarketPick,
  ThesisEntryMode,
  ThesisLegBlueprint,
  ThesisRecord,
  ThesisStance,
  TradeAction,
  TradeLegQuoteSummary,
  WalletAccountSummary,
} from '@doomorbloom/shared';
import { PROTOCOL_MIN_BET_USD } from '@doomorbloom/shared';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import { HttpError } from '../lib/auth.js';
import {
  PM_AMM_HEAVY_COMPUTE_UNITS,
  buildDepositOnlyVersionedTx,
  buildMultiLegSwapVersionedTx,
  compileInstructionsToV0Tx,
  estimatePostSeedSwapOutputMicro,
  fetchMarkets,
  marketState,
  minOutput,
  quoteSwap,
  sendSignedV0TxWithLogs,
  toDevnetPmAmmMarket,
} from '../lib/pm-amm.js';
import {
  appendAgentLog,
  creditSolWalletBalance,
  ensureSolWalletAccount,
  finalizeSolWalletDebit,
  formatWalletAccountSummary,
  getPositionById,
  getPositionsByThesisId,
  getSupabaseClient,
  getThesisById,
  insertPositions,
  insertSolWalletTransaction,
  lockSolWalletBalance,
  recordStanFeeDistribution,
  refundSolWalletLocked,
  updateThesis,
  upsertThesis,
} from '../lib/supabase.js';
import type { WardenService } from './warden.js';

const inFlightPositionIds = new Set<string>();

export function buildSwapQuotePreview(
  amountUsd: number,
  picks: ScoutMarketPick[],
): Array<{
  conditionId: string;
  question: string;
  side: 'YES' | 'NO';
  collateralUsdc: number;
  estimatedShares: number;
}> {
  return picks.map((pick) => {
    const collateralUsdc = (amountUsd * pick.weightBps) / 10_000;
    const price = Math.max(0.02, Math.min(0.98, pick.entryPrice));
    return {
      conditionId: pick.conditionId,
      question: pick.question,
      side: pick.side,
      collateralUsdc,
      estimatedShares: collateralUsdc / price,
    };
  });
}

function allocateUsdMicroAcrossLegs(totalUsd: number, weightsBps: number[]): number[] {
  const totalMicro = Math.max(10_000, Math.round(totalUsd * 1_000_000));
  const raw = weightsBps.map((w) => Math.max(1_000, Math.floor((totalMicro * w) / 10_000)));
  const sum = raw.reduce((a, b) => a + b, 0);
  raw[0] += totalMicro - sum;
  return raw;
}

/**
 * Zoomer (`trader`):
 * Ensures Predict pm-AMM pools and quotes every leg for previewing a 1-click
 * deposit-balance execution.
 */
export async function prepareMultiLegTradeTx(params: {
  warden: WardenService;
  thesisId: string;
  topic: string;
  stance: ThesisStance;
  action: TradeAction;
  userAddress: string;
  amountUsd: number;
  legs: ThesisLegBlueprint[];
  counterTake: string;
  slippageBps?: number;
}): Promise<PrepareTradeResponse> {
  const slippageBps = params.slippageBps ?? 300;

  const orientedLegs: ThesisLegBlueprint[] = params.legs.map((leg) => ({
    ...leg,
    side: params.action === 'FADE' ? (leg.side === 'YES' ? 'NO' : 'YES') : leg.side,
  }));

  const [ensured, accountRow] = await Promise.all([
    params.warden.ensurePoolsForLegs({
      legs: orientedLegs,
      thesisId: params.thesisId,
      topic: params.topic,
    }),
    ensureSolWalletAccount(params.userAddress),
  ]);

  const weights = ensured.map((e) => Math.max(100, e.blueprint.weightBps));
  const legMicros = allocateUsdMicroAcrossLegs(params.amountUsd, weights);
  const nowSecs = Math.floor(Date.now() / 1000);

  const quoteSummary: TradeLegQuoteSummary[] = [];

  for (let i = 0; i < ensured.length; i++) {
    const item = ensured[i];
    const bp = item.blueprint;
    const creatorAuthority = new PublicKey(
      bp.creatorAuthority || item.marketAccount.authority.toBase58(),
    );
    const direction: 'usdcToYes' | 'usdcToNo' =
      bp.side === 'YES' ? 'usdcToYes' : 'usdcToNo';
    const totalLegMicro = legMicros[i];
    const st = marketState(item.marketAccount, nowSecs);

    let swapInMicro = totalLegMicro;
    let estOutMicro = 0;
    let minOutMicro = 1;
    let feeMicro = Math.floor((totalLegMicro * 200) / 10_000);

    if (item.needsLiquiditySeed || st.lEff <= 0) {
      const depositMicro = Math.max(500_000, Math.floor(totalLegMicro * 0.35));
      swapInMicro = Math.max(100_000, totalLegMicro - depositMicro);
      const initialPriceBps = Math.round(st.price * 10_000) || 5_000;
      estOutMicro = estimatePostSeedSwapOutputMicro({
        depositMicro,
        swapAmountInMicro: swapInMicro,
        initialPriceBps,
        direction,
      });
      minOutMicro = Math.max(
        1,
        Math.floor((estOutMicro * (10_000 - Math.max(slippageBps, 500))) / 10_000),
      );
      feeMicro = Math.floor((swapInMicro * 200) / 10_000);
    } else {
      const q = quoteSwap(item.marketAccount, direction, swapInMicro, nowSecs);
      estOutMicro = q.out;
      minOutMicro = Math.max(1, minOutput(q, slippageBps));
      feeMicro = q.fee;
    }

    quoteSummary.push({
      conditionId: bp.conditionId,
      marketIdHex: item.marketRecord.market_id_hex,
      marketPda: item.marketRecord.market_pda,
      onchainMarketId: item.marketRecord.onchain_market_id ?? null,
      question: bp.question,
      side: bp.side,
      direction,
      collateralUsdc: totalLegMicro / 1_000_000,
      estimatedShares: estOutMicro / 1_000_000,
      minSharesOut: minOutMicro / 1_000_000,
      entryPrice: bp.side === 'YES' ? st.price : 1 - st.price,
      feeUsdc: feeMicro / 1_000_000,
      weightBps: bp.weightBps,
      rationale: bp.rationale,
      sourceType: item.marketRecord.source_type,
      creatorAuthority: creatorAuthority.toBase58(),
      resolverTrust: bp.resolverTrust ?? null,
      expiryTs: bp.expiryTs ?? item.marketRecord.expiry_ts,
      needsLiquiditySeed: item.needsLiquiditySeed,
    });
  }

  const availableBalanceUsdc = Number(
    (Number(accountRow.available_usdc_raw ?? 0) / 1_000_000).toFixed(6),
  );

  return {
    thesisId: params.thesisId,
    action: params.action,
    stance:
      params.action === 'FADE'
        ? params.stance === 'doom'
          ? 'bloom'
          : 'doom'
        : params.stance,
    topic: params.topic,
    serializedTx: '',
    serializedTxs: [],
    recentBlockhash: '',
    lookupTableAddress: null,
    preparedMarketIds: quoteSummary.map((q) => q.marketIdHex),
    legs: ensured.map((e) => e.blueprint),
    quoteSummary,
    counterTake: params.counterTake,
    simulationOk: true,
    simulationWarning: null,
    executionMode: 'deposit_balance',
    availableBalanceUsdc,
  };
}

/**
 * Zoomer (`trader`):
 * Atomically locks user's deposited mUSDC balance, executes every leg on Solana Devnet
 * using Boomer's Vault (`WARDEN_KEYPAIR`), reconciles partial failures, and records
 * positions & ledger transactions.
 */
export async function executeDepositTrade(params: {
  warden: WardenService;
  thesisId?: string;
  action: TradeAction;
  userAddress: string;
  amountUsd: number;
  entryMode: ThesisEntryMode;
  topic: string;
  stance: ThesisStance;
  rawText?: string | null;
  isPublic?: boolean;
  counterTake?: string | null;
  legs: ThesisLegBlueprint[];
  slippageBps?: number;
}): Promise<ExecuteTradeResponse> {
  const wardenKeypair = params.warden.getWardenKeypair();
  if (!wardenKeypair) {
    throw new HttpError(500, 'Doblo Vault (WARDEN_KEYPAIR) is not configured on backend.');
  }

  const totalMicro = Math.round(params.amountUsd * 1_000_000);
  const slippageBps = Math.max(params.slippageBps ?? 300, 300);

  const wardenBal = await params.warden.getWardenBalances();
  if (wardenBal.usdc < params.amountUsd) {
    throw new HttpError(
      503,
      `Doblo vault mUSDC liquidity (${wardenBal.usdc.toFixed(2)}) is below $${params.amountUsd.toFixed(2)}.`,
    );
  }
  if (wardenBal.sol < 0.02) {
    throw new HttpError(503, 'Doblo vault SOL balance is too low to broadcast Devnet swaps.');
  }

  await lockSolWalletBalance(params.userAddress, totalMicro, PROTOCOL_MIN_BET_USD);
  let settledInLedger = false;

  try {
    const orientedLegs: ThesisLegBlueprint[] = params.legs.map((leg) => ({
      ...leg,
      side: params.action === 'FADE' ? (leg.side === 'YES' ? 'NO' : 'YES') : leg.side,
    }));

    const ensured = await params.warden.ensurePoolsForLegs({
      legs: orientedLegs,
      thesisId: params.thesisId,
      topic: params.topic,
    });

    const weights = ensured.map((e) => Math.max(100, e.blueprint.weightBps));
    const legMicros = allocateUsdMicroAcrossLegs(params.amountUsd, weights);
    const wardenPub = wardenKeypair.publicKey;
    const wardenPubStr = wardenPub.toBase58();

    const creatorAuthorities = ensured.map(
      (item) =>
        new PublicKey(
          item.blueprint.creatorAuthority || item.marketAccount.authority.toBase58(),
        ),
    );
    const feeAtaIxs = await params.warden.getMissingFeeAtaInstructions(
      wardenPub,
      creatorAuthorities,
    );
    if (feeAtaIxs.length > 0) {
      const feeBuilt = await compileInstructionsToV0Tx({
        connection: params.warden.connection,
        payer: wardenPub,
        instructions: feeAtaIxs,
        computeUnitLimit: 250_000,
      });
      feeBuilt.tx.sign([wardenKeypair]);
      const feeSig = await sendSignedV0TxWithLogs(params.warden.connection, feeBuilt.tx);
      await params.warden.connection.confirmTransaction(feeSig, 'confirmed');
    }

    const succeededLegs: Array<{
      sig: string;
      legMicro: number;
      bp: ThesisLegBlueprint;
      marketIdHex: string;
      marketPda: string;
      onchainMarketId: number | null;
      sourceType: 'MIRRORED' | 'CUSTOM_PYTH' | 'CUSTOM_EVENT';
      creatorAuthority: string;
      yesMint: string;
      noMint: string;
      outcomeMint: string;
      shares: number;
      entryPrice: number;
      feeUsdc: number;
    }> = [];
    const failedLegs: Array<{ question: string; legMicro: number; reason: string }> = [];

    for (let i = 0; i < ensured.length; i++) {
      const item = ensured[i];
      const bp = item.blueprint;
      const legMicro = legMicros[i];
      const marketPda = new PublicKey(bp.marketPda!);
      const creatorAuthority = new PublicKey(
        bp.creatorAuthority || item.marketAccount.authority.toBase58(),
      );
      const direction: 'usdcToYes' | 'usdcToNo' =
        bp.side === 'YES' ? 'usdcToYes' : 'usdcToNo';

      try {
        let freshAcct =
          (await params.warden.readClient.fetchMarket(marketPda)) ?? item.marketAccount;
        let nowSecs = Math.floor(Date.now() / 1000);
        let st = marketState(freshAcct, nowSecs);
        let swapInMicro = legMicro;

        if (item.needsLiquiditySeed || st.lEff <= 0) {
          const depositMicro = Math.max(500_000, Math.floor(legMicro * 0.35));
          swapInMicro = Math.max(100_000, legMicro - depositMicro);
          const seedBuilt = await buildDepositOnlyVersionedTx({
            connection: params.warden.connection,
            client: params.warden.readClient,
            userPubkey: wardenPub,
            deposits: [{ marketPda, depositMicro }],
          });
          seedBuilt.tx.sign([wardenKeypair]);
          const seedSig = await sendSignedV0TxWithLogs(params.warden.connection, seedBuilt.tx);
          await params.warden.connection.confirmTransaction(seedSig, 'confirmed');

          freshAcct = (await params.warden.readClient.fetchMarket(marketPda)) ?? freshAcct;
          nowSecs = Math.floor(Date.now() / 1000);
          st = marketState(freshAcct, nowSecs);
        }

        const q = quoteSwap(freshAcct, direction, swapInMicro, nowSecs);
        const minOutMicro = Math.max(1, minOutput(q, slippageBps));

        const swapBuilt = await buildMultiLegSwapVersionedTx({
          connection: params.warden.connection,
          client: params.warden.readClient,
          userPubkey: wardenPub,
          legs: [
            {
              marketPda,
              creatorAuthority,
              direction,
              amountInMicro: swapInMicro,
              minOutputMicro: minOutMicro,
            },
          ],
          computeUnitLimit: PM_AMM_HEAVY_COMPUTE_UNITS,
        });
        swapBuilt.tx.sign([wardenKeypair]);
        const sig = await sendSignedV0TxWithLogs(params.warden.connection, swapBuilt.tx);
        await params.warden.connection.confirmTransaction(sig, 'confirmed');

        const confirmedTx = await params.warden.waitForConfirmedTransaction(sig);
        const yesMint = params.warden.readClient.yesMint(marketPda).toBase58();
        const noMint = params.warden.readClient.noMint(marketPda).toBase58();
        const outcomeMint = bp.side === 'YES' ? yesMint : noMint;

        const preByIdx = new Map<number, number>();
        for (const pre of confirmedTx?.meta?.preTokenBalances ?? []) {
          if (pre.owner === wardenPubStr && pre.mint === outcomeMint) {
            preByIdx.set(pre.accountIndex, Number(pre.uiTokenAmount.uiAmountString ?? 0));
          }
        }
        let observedShares = 0;
        for (const post of confirmedTx?.meta?.postTokenBalances ?? []) {
          if (post.owner === wardenPubStr && post.mint === outcomeMint) {
            const before = preByIdx.get(post.accountIndex) ?? 0;
            const after = Number(post.uiTokenAmount.uiAmountString ?? 0);
            observedShares += Math.max(0, after - before);
          }
        }

        const shares = observedShares > 0 ? observedShares : q.out / 1_000_000;
        succeededLegs.push({
          sig,
          legMicro,
          bp,
          marketIdHex: item.marketRecord.market_id_hex,
          marketPda: item.marketRecord.market_pda,
          onchainMarketId: item.marketRecord.onchain_market_id ?? null,
          sourceType: item.marketRecord.source_type,
          creatorAuthority: creatorAuthority.toBase58(),
          yesMint,
          noMint,
          outcomeMint,
          shares,
          entryPrice: bp.side === 'YES' ? st.price : 1 - st.price,
          feeUsdc: q.fee / 1_000_000,
        });
      } catch (legErr) {
        failedLegs.push({
          question: bp.question,
          legMicro,
          reason: legErr instanceof Error ? legErr.message : String(legErr),
        });
      }
    }

    if (succeededLegs.length === 0) {
      await refundSolWalletLocked(params.userAddress, totalMicro);
      settledInLedger = true;
      await insertSolWalletTransaction({
        user_address: params.userAddress,
        type: 'bet_refund',
        usdc_amount_raw: totalMicro,
        usd_amount: totalMicro / 1_000_000,
        status: 'refunded',
        metadata: { source: 'trade_failed_refund', failedLegs },
      }).catch(() => undefined);
      throw new HttpError(
        400,
        failedLegs[0]?.reason || 'All trade legs failed on Solana Devnet.',
      );
    }

    const succeededMicro = succeededLegs.reduce((sum, l) => sum + l.legMicro, 0);
    const failedMicro = Math.max(0, totalMicro - succeededMicro);
    const primarySig = succeededLegs[0].sig;

    let accountRow = await finalizeSolWalletDebit(params.userAddress, succeededMicro);
    if (failedMicro > 0) {
      accountRow = await refundSolWalletLocked(params.userAddress, failedMicro);
      await insertSolWalletTransaction({
        user_address: params.userAddress,
        type: 'bet_refund',
        usdc_amount_raw: failedMicro,
        usd_amount: failedMicro / 1_000_000,
        status: 'refunded',
        metadata: { source: 'trade_partial_refund', failedLegs },
      }).catch(() => undefined);
    }
    settledInLedger = true;

    const sb = getSupabaseClient();
    let parentThesis: ThesisRecord | null = null;
    if (params.thesisId) {
      parentThesis = await getThesisById(params.thesisId);
    }

    const effectiveUsd = Number((succeededMicro / 1_000_000).toFixed(6));
    const stakeMicroStr = String(succeededMicro);
    let targetThesis: ThesisRecord;

    if (
      parentThesis &&
      parentThesis.status === 'open' &&
      params.action === 'ORIGINAL' &&
      parentThesis.user_address === params.userAddress
    ) {
      await updateThesis(parentThesis.id, {
        status: 'active',
        trade_tx_sig: primarySig,
        legs_blueprint: orientedLegs,
        counter_take: params.counterTake ?? parentThesis.counter_take ?? null,
      });
      await sb
        .from('sol_theses')
        .update({
          amount_usd: effectiveUsd,
          stake_usdc_raw: stakeMicroStr,
          deposit_amount_raw: stakeMicroStr,
          funding_source: 'deposit_balance',
          swap_tx_hash: primarySig,
          position_tx_hash: primarySig,
          ...(typeof params.isPublic === 'boolean' ? { is_public: params.isPublic } : {}),
        })
        .eq('id', parentThesis.id);
      targetThesis = (await getThesisById(parentThesis.id)) ?? parentThesis;
    } else {
      const effectiveStance: ThesisStance =
        params.action === 'FADE'
          ? (parentThesis?.stance ?? params.stance) === 'doom'
            ? 'bloom'
            : 'doom'
          : params.stance;

      targetThesis = await upsertThesis({
        onchain_thesis_id: `sol:${primarySig.slice(0, 24)}`,
        user_address: params.userAddress,
        topic: parentThesis?.topic ?? params.topic,
        stance: effectiveStance,
        entry_mode: params.entryMode,
        raw_text: params.rawText ?? parentThesis?.raw_text ?? null,
        is_public: params.action === 'ORIGINAL' ? (params.isPublic ?? true) : false,
        parent_thesis_id: parentThesis?.id ?? null,
        trade_action: params.action,
        counter_take: params.counterTake ?? parentThesis?.counter_take ?? null,
        legs_blueprint: orientedLegs,
        amount_usd: effectiveUsd,
        stake_usdc_raw: stakeMicroStr,
        funding_source: 'deposit_balance',
        trade_tx_sig: primarySig,
        status: 'active',
      });
    }

    await insertSolWalletTransaction({
      user_address: params.userAddress,
      type: 'bet_debit',
      token_address: params.warden.readClient.collateralMint.toBase58(),
      token_symbol: 'USDC',
      usdc_amount_raw: succeededMicro,
      usd_amount: effectiveUsd,
      tx_hash: primarySig,
      reference_id: targetThesis.id,
      status: 'completed',
      metadata: {
        source: 'trade_entry',
        thesisId: targetThesis.id,
        action: params.action,
        legCount: succeededLegs.length,
        signatures: succeededLegs.map((l) => l.sig),
      },
    }).catch(() => undefined);

    const marketPdas = succeededLegs.map((l) => new PublicKey(l.marketPda));
    const freshAccounts = await fetchMarkets(params.warden.readClient, marketPdas).catch(
      () => [],
    );

    const positionInputs = await Promise.all(
      succeededLegs.map(async (leg, idx) => {
        const fresh = freshAccounts[idx];
        const pda = new PublicKey(leg.marketPda);
        let currentPrice = leg.entryPrice;

        if (fresh) {
          const decoded = toDevnetPmAmmMarket(params.warden.readClient, pda, fresh);
          currentPrice = leg.bp.side === 'YES' ? decoded.yesPrice : decoded.noPrice;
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

        const effectiveCreator = fresh?.authority.toBase58() ?? leg.creatorAuthority;
        if (effectiveCreator === wardenPubStr && leg.feeUsdc > 0) {
          const creatorFeeUsdc = Number((leg.feeUsdc * 0.5).toFixed(6));
          const dist = await recordStanFeeDistribution({
            marketPda: leg.marketPda,
            marketIdHex: leg.marketIdHex,
            topic: targetThesis.topic,
            tradeTxSig: leg.sig,
            tradeAction: params.action,
            swapVolumeUsdc: leg.legMicro / 1_000_000,
            creatorFeeUsdc,
          }).catch(() => ({ distributedUsdc: 0, stanCount: 0 }));

          if (dist.distributedUsdc > 0) {
            await appendAgentLog({
              thesisId: targetThesis.id,
              agentRole: 'warden',
              eventType: 'stan_fee',
              message: `Boomer routed ${dist.distributedUsdc.toFixed(4)} mUSDC creator swap fees to ${dist.stanCount} ${targetThesis.topic} Stan LP(s).`,
              txHash: leg.sig,
              metadata: {
                marketPda: leg.marketPda,
                topic: targetThesis.topic,
                distributedUsdc: dist.distributedUsdc,
                stanCount: dist.stanCount,
              },
            });
          }
        }

        return {
          thesis_id: targetThesis.id,
          onchain_position_id: leg.onchainMarketId,
          condition_id: leg.bp.conditionId,
          market_slug: leg.marketIdHex,
          question: leg.bp.question,
          side: leg.bp.side,
          entry_price: leg.entryPrice,
          current_price: currentPrice,
          collateral_usdc: leg.legMicro / 1_000_000,
          shares: leg.shares,
          rationale: leg.bp.rationale,
          status: 'OPEN' as const,
          market_id_hex: leg.marketIdHex,
          onchain_market_id: leg.onchainMarketId,
          market_pda: leg.marketPda,
          yes_mint: leg.yesMint,
          no_mint: leg.noMint,
          position_pda: leg.outcomeMint,
          user_address: params.userAddress,
          source_type: leg.sourceType,
          trade_tx_sig: leg.sig,
        };
      }),
    );

    const positions = await insertPositions(positionInputs);

    await appendAgentLog({
      thesisId: targetThesis.id,
      agentRole: 'trader',
      eventType: 'pm_amm_swap',
      message: `Zoomer executed ${params.action} from Doblo balance ($${effectiveUsd.toFixed(
        2,
      )} mUSDC across ${positions.length} pm-AMM pools) for ${params.userAddress.slice(0, 6)}...`,
      txHash: primarySig,
      metadata: {
        action: params.action,
        amountUsd: effectiveUsd,
        positionCount: positions.length,
        signatures: succeededLegs.map((l) => l.sig),
        marketPdas: succeededLegs.map((l) => l.marketPda),
        partialRefundUsdc: failedMicro > 0 ? failedMicro / 1_000_000 : 0,
      },
    });

    return {
      ok: true,
      thesis: targetThesis,
      positions,
      signatures: succeededLegs.map((l) => l.sig),
      primarySignature: primarySig,
      ...(failedMicro > 0 ? { partialRefundUsdc: failedMicro / 1_000_000 } : {}),
      account: formatWalletAccountSummary(accountRow),
    };
  } catch (err) {
    if (!settledInLedger) {
      await refundSolWalletLocked(params.userAddress, totalMicro).catch((refundErr) => {
        console.error('CRITICAL: Failed refunding locked bet balance:', refundErr);
      });
    }
    throw err;
  }
}

/**
 * Zoomer (`trader`):
 * Sells an open deposit-funded position on-chain via Boomer's Vault (`WARDEN_KEYPAIR`)
 * and credits the exact mUSDC proceeds directly to the user's Doblo balance.
 */
export async function executeSellPosition(params: {
  warden: WardenService;
  positionId: string;
  userAddress: string;
  sellBps?: number;
  slippageBps?: number;
}): Promise<{
  ok: boolean;
  position: PositionRecord;
  payoutUsdc: number;
  signature: string;
  account: WalletAccountSummary;
}> {
  if (inFlightPositionIds.has(params.positionId)) {
    throw new HttpError(409, 'Position sell already in progress.');
  }
  inFlightPositionIds.add(params.positionId);

  try {
    const wardenKeypair = params.warden.getWardenKeypair();
    if (!wardenKeypair) {
      throw new HttpError(500, 'Doblo Vault (WARDEN_KEYPAIR) is not configured on backend.');
    }

    const pos = await getPositionById(params.positionId);
    if (!pos) throw new HttpError(404, `Position ${params.positionId} not found.`);
    if (pos.status !== 'OPEN') {
      throw new HttpError(400, `Position is ${pos.status}, not OPEN.`);
    }
    if (!pos.market_pda) {
      throw new HttpError(400, `Position ${params.positionId} has no market_pda.`);
    }

    const parentThesis = await getThesisById(pos.thesis_id);
    const ownerAddress = pos.user_address || parentThesis?.user_address || null;
    if (ownerAddress !== params.userAddress) {
      throw new HttpError(403, 'You do not own this position.');
    }
    if (parentThesis?.funding_source && parentThesis.funding_source !== 'deposit_balance') {
      throw new HttpError(
        400,
        'Legacy on-wallet positions are held in your external wallet, not the Doblo vault.',
      );
    }

    const marketPda = new PublicKey(pos.market_pda);
    const acct = await params.warden.readClient.fetchMarket(marketPda);
    if (!acct) {
      throw new HttpError(404, `Market ${pos.market_pda} not found on Devnet.`);
    }

    const st = marketState(acct);
    if (st.resolved || st.expired) {
      throw new HttpError(
        400,
        'Market is already expired or resolved; claim winnings instead of early sell.',
      );
    }

    const wardenPub = wardenKeypair.publicKey;
    const wardenPubStr = wardenPub.toBase58();
    const sellBps = Math.max(100, Math.min(10_000, params.sellBps ?? 10_000));
    const slippageBps = Math.max(params.slippageBps ?? 300, 300);

    const yesMint = params.warden.readClient.yesMint(marketPda);
    const noMint = params.warden.readClient.noMint(marketPda);
    const outcomeMint = pos.side === 'YES' ? yesMint : noMint;
    const wardenOutcomeAta = getAssociatedTokenAddressSync(
      outcomeMint,
      wardenPub,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    const ataInfo = await params.warden.connection.getAccountInfo(wardenOutcomeAta, 'confirmed');
    const wardenAtaRaw =
      ataInfo && ataInfo.data.length >= 72 ? Number(ataInfo.data.readBigUInt64LE(64)) : 0;

    if (wardenAtaRaw < 1000) {
      throw new HttpError(
        400,
        'No outcome shares available in the Doblo vault for this position.',
      );
    }

    // Cap strictly by this user's tracked shares so pooled ATAs never oversell other users' shares.
    const userShareMicro = Math.floor((pos.shares * 1_000_000 * sellBps) / 10_000);
    const sellMicro = Math.min(userShareMicro, wardenAtaRaw);
    if (sellMicro <= 0) {
      throw new HttpError(400, 'Position share amount is too small to sell.');
    }

    const direction: 'yesToUsdc' | 'noToUsdc' = pos.side === 'YES' ? 'yesToUsdc' : 'noToUsdc';
    const q = quoteSwap(acct, direction, sellMicro);
    const minUsdcOutMicro = Math.max(1, minOutput(q, slippageBps));

    const feeAtas = await params.warden.getMissingFeeAtaInstructions(wardenPub, [acct.authority]);
    const usdcAta = getAssociatedTokenAddressSync(
      acct.collateralMint,
      wardenPub,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    const userUsdcAtaIx = createAssociatedTokenAccountIdempotentInstruction(
      wardenPub,
      usdcAta,
      wardenPub,
      acct.collateralMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    const built = await buildMultiLegSwapVersionedTx({
      connection: params.warden.connection,
      client: params.warden.readClient,
      userPubkey: wardenPub,
      legs: [
        {
          marketPda,
          creatorAuthority: acct.authority,
          direction,
          amountInMicro: sellMicro,
          minOutputMicro: minUsdcOutMicro,
        },
      ],
      prependInstructions: [userUsdcAtaIx, ...feeAtas],
      computeUnitLimit: PM_AMM_HEAVY_COMPUTE_UNITS,
    });
    built.tx.sign([wardenKeypair]);
    const sig = await sendSignedV0TxWithLogs(params.warden.connection, built.tx);
    await params.warden.connection.confirmTransaction(sig, 'confirmed');

    const confirmedTx = await params.warden.waitForConfirmedTransaction(sig);
    const usdcMint = params.warden.readClient.collateralMint.toBase58();
    const preByIdx = new Map<number, number>();
    for (const pre of confirmedTx?.meta?.preTokenBalances ?? []) {
      if (pre.owner === wardenPubStr && pre.mint === usdcMint) {
        preByIdx.set(pre.accountIndex, Number(pre.uiTokenAmount.uiAmountString ?? 0));
      }
    }
    let usdcDelta = 0;
    for (const post of confirmedTx?.meta?.postTokenBalances ?? []) {
      if (post.owner === wardenPubStr && post.mint === usdcMint) {
        const before = preByIdx.get(post.accountIndex) ?? 0;
        const after = Number(post.uiTokenAmount.uiAmountString ?? 0);
        usdcDelta += Math.max(0, after - before);
      }
    }

    const payoutUsdc = Number(
      (usdcDelta > 0 ? usdcDelta : q.out / 1_000_000).toFixed(6),
    );
    const payoutRaw = Math.floor(payoutUsdc * 1_000_000);

    const sb = getSupabaseClient();
    const { data: updatedPos, error: updErr } = await sb
      .from('sol_positions')
      .update({
        status: 'CLOSED',
        payout_usdc: payoutUsdc,
        settlement_tx_hash: sig,
        claim_tx_sig: sig,
        updated_at: new Date().toISOString(),
      })
      .eq('id', pos.id)
      .select('*')
      .single();
    if (updErr) throw new Error(`Failed updating position ${pos.id}: ${updErr.message}`);

    const siblingPositions = await getPositionsByThesisId(pos.thesis_id);
    if (siblingPositions.length > 0 && siblingPositions.every((p) => p.status !== 'OPEN')) {
      await updateThesis(pos.thesis_id, { status: 'settled' }).catch(() => undefined);
    }

    const accountRow = await creditSolWalletBalance(params.userAddress, payoutRaw);
    await insertSolWalletTransaction({
      user_address: params.userAddress,
      type: 'winnings_credit',
      token_address: usdcMint,
      token_symbol: 'USDC',
      usdc_amount_raw: payoutRaw,
      usd_amount: payoutUsdc,
      tx_hash: sig,
      reference_id: pos.id,
      status: 'completed',
      metadata: { source: 'trade_sell', positionId: pos.id, marketPda: pos.market_pda },
    }).catch(() => undefined);

    // Update market snapshot & Stan creator fee distribution
    const freshAfter = await params.warden.readClient.fetchMarket(marketPda).catch(() => null);
    if (freshAfter) {
      const decoded = toDevnetPmAmmMarket(params.warden.readClient, marketPda, freshAfter);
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

    if (acct.authority.toBase58() === wardenPubStr && payoutUsdc > 0) {
      const { data: mktRow } = await sb
        .from('sol_markets')
        .select('market_id_hex, topic')
        .eq('market_pda', pos.market_pda)
        .maybeSingle();
      const grossUsdc = payoutUsdc / 0.98;
      const creatorFeeUsdc = Number((grossUsdc * 0.01).toFixed(6));
      await recordStanFeeDistribution({
        marketPda: pos.market_pda,
        marketIdHex:
          (mktRow as { market_id_hex?: string } | null)?.market_id_hex ||
          pos.market_id_hex ||
          pos.market_slug,
        topic: (mktRow as { topic?: string | null } | null)?.topic ?? null,
        tradeTxSig: sig,
        tradeAction: 'SELL',
        swapVolumeUsdc: grossUsdc,
        creatorFeeUsdc,
      }).catch(() => undefined);
    }

    await appendAgentLog({
      thesisId: pos.thesis_id,
      agentRole: 'trader',
      eventType: 'pm_amm_sell',
      message: `Zoomer sold "${pos.question}" for $${payoutUsdc.toFixed(2)} mUSDC (credited to Doblo balance).`,
      txHash: sig,
      metadata: { positionId: pos.id, payoutUsdc, userAddress: params.userAddress },
    });

    return {
      ok: true,
      position: updatedPos as PositionRecord,
      payoutUsdc,
      signature: sig,
      account: formatWalletAccountSummary(accountRow),
    };
  } finally {
    inFlightPositionIds.delete(params.positionId);
  }
}
