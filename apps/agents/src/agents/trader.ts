import type {
  PrepareTradeResponse,
  ScoutMarketPick,
  ThesisLegBlueprint,
  TradeAction,
  TradeLegQuoteSummary,
} from '@doomorbloom/shared';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { AddressLookupTableAccount, PublicKey, TransactionInstruction } from '@solana/web3.js';
import {
  PM_AMM_HEAVY_COMPUTE_UNITS,
  buildDepositOnlyVersionedTx,
  buildMultiLegSwapVersionedTx,
  compileInstructionsToV0Tx,
  estimatePostSeedSwapOutputMicro,
  marketState,
  minOutput,
  quoteSwap,
} from '../lib/pm-amm.js';
import { getPositionById } from '../lib/supabase.js';
import type { WardenService } from './warden.js';

const SOLANA_MAX_TX_BYTES = 1232;
const MAX_ESTIMATED_CUS_PER_TX = 1_150_000;

function estimateLegComputeUnits(leg: unknown): number {
  const depositMicro = (leg as { depositMicro?: number } | null)?.depositMicro;
  return depositMicro && depositMicro > 0 ? 1_200_000 : 720_000;
}

function chunkLegsByComputeBudget<T>(
  legs: T[],
  feeAtaIxCount: number,
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentCus = feeAtaIxCount * 30_000;

  for (const leg of legs) {
    const legCus = estimateLegComputeUnits(leg);
    if (current.length > 0 && currentCus + legCus > MAX_ESTIMATED_CUS_PER_TX) {
      chunks.push(current);
      current = [leg];
      currentCus = legCus;
    } else {
      current.push(leg);
      currentCus += legCus;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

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
 * Assembles 1-click multi-leg Predict pm-AMM `VersionedTransaction`s with exact curve quotes
 * (`quoteSwap` + 2% protocol fee + slippage tolerance), optional Boomer ALT compression,
 * and pre-flight `simulateTransaction`.
 */
export async function prepareMultiLegTradeTx(params: {
  warden: WardenService;
  thesisId: string;
  topic: string;
  stance: 'doom' | 'bloom';
  action: TradeAction;
  userAddress: string;
  amountUsd: number;
  legs: ThesisLegBlueprint[];
  counterTake: string;
  slippageBps?: number;
}): Promise<PrepareTradeResponse> {
  const userPubkey = new PublicKey(params.userAddress);
  const slippageBps = params.slippageBps ?? 200;

  // Apply APE vs FADE polarity BEFORE ensuring/quoting pools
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
  const nowSecs = Math.floor(Date.now() / 1000);

  const legTxInputs: Array<{
    marketPda: PublicKey;
    creatorAuthority: PublicKey;
    direction: 'usdcToYes' | 'usdcToNo';
    amountInMicro: number;
    minOutputMicro: number;
    depositMicro?: number;
  }> = [];

  const quoteSummary: TradeLegQuoteSummary[] = [];

  for (let i = 0; i < ensured.length; i++) {
    const item = ensured[i];
    const bp = item.blueprint;
    const marketPda = new PublicKey(bp.marketPda!);
    const creatorAuthority = new PublicKey(
      bp.creatorAuthority || item.marketAccount.authority.toBase58(),
    );
    const direction: 'usdcToYes' | 'usdcToNo' =
      bp.side === 'YES' ? 'usdcToYes' : 'usdcToNo';
    const totalLegMicro = legMicros[i];
    const st = marketState(item.marketAccount, nowSecs);

    let swapInMicro = totalLegMicro;
    let depositMicro = 0;
    let estOutMicro = 0;
    let minOutMicro = 1;
    let feeMicro = Math.floor((totalLegMicro * 200) / 10_000);

    if (item.needsLiquiditySeed || st.lEff <= 0) {
      // Pool was initialized without initial LP; allocate 35% of leg stake as initial LP + 65% swap
      depositMicro = Math.max(500_000, Math.floor(totalLegMicro * 0.35));
      swapInMicro = Math.max(100_000, totalLegMicro - depositMicro);
      const initialPriceBps = Math.round(st.price * 10_000) || 5_000;
      estOutMicro = estimatePostSeedSwapOutputMicro({
        depositMicro,
        swapAmountInMicro: swapInMicro,
        initialPriceBps,
        direction,
      });
      minOutMicro = Math.max(1, Math.floor((estOutMicro * (10_000 - Math.max(slippageBps, 500))) / 10_000));
      feeMicro = Math.floor((swapInMicro * 200) / 10_000);
    } else {
      const q = quoteSwap(item.marketAccount, direction, swapInMicro, nowSecs);
      estOutMicro = q.out;
      minOutMicro = Math.max(1, minOutput(q, slippageBps));
      feeMicro = q.fee;
    }

    legTxInputs.push({
      marketPda,
      creatorAuthority,
      direction,
      amountInMicro: swapInMicro,
      minOutputMicro: minOutMicro,
      depositMicro: depositMicro > 0 ? depositMicro : undefined,
    });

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

  const creatorAuthorities = legTxInputs.map((l) => l.creatorAuthority);
  const feeAtaIxs = await params.warden.getMissingFeeAtaInstructions(userPubkey, creatorAuthorities);

  const estimatedTotalCus =
    feeAtaIxs.length * 30_000 +
    legTxInputs.reduce((sum, leg) => sum + estimateLegComputeUnits(leg), 0);

  const seedLegs = legTxInputs.filter((l) => l.depositMicro && l.depositMicro > 0);
  const swapOnlyLegs = legTxInputs.map(({ depositMicro: _ignored, ...rest }) => rest);

  let lookupTable: AddressLookupTableAccount | null = null;
  const serializedTxs: string[] = [];
  const txsToSimulate: Array<{
    tx: Awaited<ReturnType<typeof buildMultiLegSwapVersionedTx>>['tx'];
    recentBlockhash: string;
    legs: typeof swapOnlyLegs;
    isSeedTx?: boolean;
    dependsOnSeed?: boolean;
  }> = [];

  // Never bundle depositLiquidity + swap into one transaction (deposit alone can take 600k–1.18M CUs).
  for (const seedLeg of seedLegs) {
    const seedBuilt = await buildDepositOnlyVersionedTx({
      connection: params.warden.connection,
      client: params.warden.readClient,
      userPubkey,
      deposits: [{ marketPda: seedLeg.marketPda, depositMicro: seedLeg.depositMicro! }],
    });
    txsToSimulate.push({
      tx: seedBuilt.tx,
      recentBlockhash: seedBuilt.recentBlockhash,
      legs: [],
      isSeedTx: true,
    });
  }

  const seededMarketSet = new Set(seedLegs.map((l) => l.marketPda.toBase58()));

  if (estimatedTotalCus <= MAX_ESTIMATED_CUS_PER_TX && seedLegs.length === 0) {
    let built = await buildMultiLegSwapVersionedTx({
      connection: params.warden.connection,
      client: params.warden.readClient,
      userPubkey,
      legs: swapOnlyLegs,
      prependInstructions: feeAtaIxs,
    });
    let rawBytes = built.tx.serialize();
    if (rawBytes.length > SOLANA_MAX_TX_BYTES) {
      lookupTable = await params.warden.getLookupTableForMarkets(
        swapOnlyLegs.map((l) => l.marketPda),
      );
      if (lookupTable) {
        built = await buildMultiLegSwapVersionedTx({
          connection: params.warden.connection,
          client: params.warden.readClient,
          userPubkey,
          legs: swapOnlyLegs,
          lookupTables: [lookupTable],
          prependInstructions: feeAtaIxs,
        });
        rawBytes = built.tx.serialize();
      }
    }
    if (rawBytes.length <= SOLANA_MAX_TX_BYTES) {
      txsToSimulate.push({
        tx: built.tx,
        recentBlockhash: built.recentBlockhash,
        legs: swapOnlyLegs,
      });
    }
  }

  if (!txsToSimulate.some((t) => !t.isSeedTx)) {
    // Split legs into CU-bounded & byte-bounded transactions without forcing ALTs
    // (1-leg swap txs fit under 1232 bytes natively and stay ~550k–750k CUs)
    const chunks = chunkLegsByComputeBudget(swapOnlyLegs, feeAtaIxs.length);
    for (let i = 0; i < chunks.length; i += 1) {
      const slice = chunks[i];
      const prepend = i === 0 ? feeAtaIxs : undefined;
      const chunkBuilt = await buildMultiLegSwapVersionedTx({
        connection: params.warden.connection,
        client: params.warden.readClient,
        userPubkey,
        legs: slice,
        prependInstructions: prepend,
      });
      if (chunkBuilt.tx.serialize().length <= SOLANA_MAX_TX_BYTES) {
        txsToSimulate.push({
          tx: chunkBuilt.tx,
          recentBlockhash: chunkBuilt.recentBlockhash,
          legs: slice,
          dependsOnSeed: slice.some((l) => seededMarketSet.has(l.marketPda.toBase58())),
        });
      } else if (slice.length > 1) {
        for (let j = 0; j < slice.length; j += 1) {
          const singleBuilt = await buildMultiLegSwapVersionedTx({
            connection: params.warden.connection,
            client: params.warden.readClient,
            userPubkey,
            legs: [slice[j]],
            prependInstructions: i === 0 && j === 0 ? feeAtaIxs : undefined,
          });
          txsToSimulate.push({
            tx: singleBuilt.tx,
            recentBlockhash: singleBuilt.recentBlockhash,
            legs: [slice[j]],
            dependsOnSeed: seededMarketSet.has(slice[j].marketPda.toBase58()),
          });
        }
      } else {
        lookupTable ??= await params.warden.getLookupTableForMarkets(
          swapOnlyLegs.map((l) => l.marketPda),
        );
        const altBuilt = await buildMultiLegSwapVersionedTx({
          connection: params.warden.connection,
          client: params.warden.readClient,
          userPubkey,
          legs: slice,
          lookupTables: lookupTable ? [lookupTable] : undefined,
          prependInstructions: prepend,
        });
        txsToSimulate.push({
          tx: altBuilt.tx,
          recentBlockhash: altBuilt.recentBlockhash,
          legs: slice,
          dependsOnSeed: slice.some((l) => seededMarketSet.has(l.marketPda.toBase58())),
        });
      }
    }
  }

  // Simulate every chunked transaction; if any multi-leg chunk still hits CU limits,
  // automatically split it down to 1-leg transactions without an ALT.
  let simulationOk = true;
  let simulationWarning: string | null = null;
  for (let i = 0; i < txsToSimulate.length; i += 1) {
    if (txsToSimulate[i].dependsOnSeed) {
      // Swap depends on an earlier user seed tx in this batch, so pre-seed simulation cannot see LP yet.
      continue;
    }
    try {
      const sim = await params.warden.connection.simulateTransaction(txsToSimulate[i].tx, {
        sigVerify: false,
        replaceRecentBlockhash: true,
      });
      if (sim.value.err) {
        const errJson = JSON.stringify(sim.value.err);
        if (
          /(ComputationalBudgetExceeded|ProgramFailedToComplete)/i.test(errJson) &&
          txsToSimulate[i].legs.length > 1
        ) {
          const splitLegs = txsToSimulate[i].legs;
          const replacements: typeof txsToSimulate = [];
          for (let j = 0; j < splitLegs.length; j += 1) {
            const singleBuilt = await buildMultiLegSwapVersionedTx({
              connection: params.warden.connection,
              client: params.warden.readClient,
              userPubkey,
              legs: [splitLegs[j]],
              prependInstructions: i === 0 && j === 0 ? feeAtaIxs : undefined,
            });
            replacements.push({
              tx: singleBuilt.tx,
              recentBlockhash: singleBuilt.recentBlockhash,
              legs: [splitLegs[j]],
            });
          }
          txsToSimulate.splice(i, 1, ...replacements);
          i -= 1;
          continue;
        }
        const isInsufficientVault = /"Custom":6015/.test(errJson);
        simulationOk = false;
        const prefix = txsToSimulate.length > 1 ? `Tx ${i + 1}/${txsToSimulate.length} preflight` : 'Preflight';
        simulationWarning = isInsufficientVault
          ? `${prefix} simulation failed: pool vault lacks collateral for this bet size (InsufficientVault 6015). Try a smaller amount.`
          : `${prefix} simulation note: ${errJson} (check user Devnet mUSDC & SOL balance).`;
        break;
      }
    } catch (err) {
      simulationOk = false;
      simulationWarning = `Preflight simulation skipped: ${err instanceof Error ? err.message : String(err)}`;
      break;
    }
  }

  serializedTxs.length = 0;
  for (const item of txsToSimulate) {
    serializedTxs.push(Buffer.from(item.tx.serialize()).toString('base64'));
  }

  return {
    thesisId: params.thesisId,
    action: params.action,
    stance: params.action === 'FADE' ? (params.stance === 'doom' ? 'bloom' : 'doom') : params.stance,
    topic: params.topic,
    serializedTx: serializedTxs[0],
    serializedTxs,
    recentBlockhash: txsToSimulate[0]?.recentBlockhash ?? '',
    lookupTableAddress: lookupTable?.key.toBase58() ?? null,
    preparedMarketIds: quoteSummary.map((q) => q.marketIdHex),
    legs: ensured.map((e) => e.blueprint),
    quoteSummary,
    counterTake: params.counterTake,
    simulationOk,
    simulationWarning,
  };
}

/**
 * Prepares a 1-click early exit (`yesToUsdc` / `noToUsdc`) VersionedTransaction for an open position.
 */
export async function prepareSellPositionTx(params: {
  warden: WardenService;
  positionId: string;
  userAddress: string;
  sellBps?: number;
  slippageBps?: number;
}): Promise<{
  positionId: string;
  marketPda: string;
  direction: 'yesToUsdc' | 'noToUsdc';
  sharesSold: number;
  estimatedUsdcOut: number;
  minUsdcOut: number;
  serializedTx: string;
  recentBlockhash: string;
  simulationOk: boolean;
  simulationWarning: string | null;
}> {
  const pos = await getPositionById(params.positionId);
  if (!pos) throw new Error(`Position ${params.positionId} not found.`);
  if (!pos.market_pda) throw new Error(`Position ${params.positionId} has no market_pda.`);

  const userPubkey = new PublicKey(params.userAddress);
  const marketPda = new PublicKey(pos.market_pda);
  const acct = await params.warden.readClient.fetchMarket(marketPda);
  if (!acct) throw new Error(`Market ${pos.market_pda} not found on Devnet.`);

  const st = marketState(acct);
  if (st.resolved || st.expired) {
    throw new Error('Market is already expired or resolved; use claim winnings instead of early sell.');
  }

  const sellBps = Math.max(100, Math.min(10_000, params.sellBps ?? 10_000));
  const slippageBps = params.slippageBps ?? 200;

  const yesMint = params.warden.readClient.yesMint(marketPda);
  const noMint = params.warden.readClient.noMint(marketPda);
  const outcomeMint = pos.side === 'YES' ? yesMint : noMint;
  const userOutcomeAta = getAssociatedTokenAddressSync(
    outcomeMint,
    userPubkey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );

  let sellMicro = Math.floor((pos.shares * 1_000_000 * sellBps) / 10_000);
  const ataInfo = await params.warden.connection.getAccountInfo(userOutcomeAta, 'confirmed');
  if (ataInfo && ataInfo.data.length >= 72) {
    const onchainRaw = Number(ataInfo.data.readBigUInt64LE(64));
    if (onchainRaw > 0) {
      sellMicro = Math.min(sellMicro, Math.floor((onchainRaw * sellBps) / 10_000));
    }
  }
  if (sellMicro <= 0) {
    throw new Error('No outcome shares available to sell on-chain.');
  }

  const direction: 'yesToUsdc' | 'noToUsdc' = pos.side === 'YES' ? 'yesToUsdc' : 'noToUsdc';
  const q = quoteSwap(acct, direction, sellMicro);
  const minUsdcOutMicro = Math.max(1, minOutput(q, slippageBps));

  const feeAtas = await params.warden.getMissingFeeAtaInstructions(userPubkey, [acct.authority]);
  const usdcAta = getAssociatedTokenAddressSync(
    acct.collateralMint,
    userPubkey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  const userUsdcAtaIx = createAssociatedTokenAccountIdempotentInstruction(
    userPubkey,
    usdcAta,
    userPubkey,
    acct.collateralMint,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );

  const built = await buildMultiLegSwapVersionedTx({
    connection: params.warden.connection,
    client: params.warden.readClient,
    userPubkey,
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
  });

  let simulationOk = false;
  let simulationWarning: string | null = null;
  try {
    const sim = await params.warden.connection.simulateTransaction(built.tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    if (sim.value.err) {
      simulationWarning = `Sell simulation note: ${JSON.stringify(sim.value.err)}`;
    } else {
      simulationOk = true;
    }
  } catch (err) {
    simulationWarning = `Sell simulation skipped: ${err instanceof Error ? err.message : String(err)}`;
  }

  return {
    positionId: pos.id,
    marketPda: pos.market_pda,
    direction,
    sharesSold: sellMicro / 1_000_000,
    estimatedUsdcOut: q.out / 1_000_000,
    minUsdcOut: minUsdcOutMicro / 1_000_000,
    serializedTx: Buffer.from(built.tx.serialize()).toString('base64'),
    recentBlockhash: built.recentBlockhash,
    simulationOk,
    simulationWarning,
  };
}

/**
 * Prepares a 1-click `claimWinnings` VersionedTransaction for a resolved winning position.
 */
export async function prepareClaimPositionTx(params: {
  warden: WardenService;
  positionId: string;
  userAddress: string;
}): Promise<{
  positionId: string;
  marketPda: string;
  estimatedPayoutUsdc: number;
  serializedTx: string;
  recentBlockhash: string;
  simulationOk: boolean;
  simulationWarning: string | null;
}> {
  const pos = await getPositionById(params.positionId);
  if (!pos) throw new Error(`Position ${params.positionId} not found.`);
  if (!pos.market_pda) throw new Error(`Position ${params.positionId} has no market_pda.`);

  const userPubkey = new PublicKey(params.userAddress);
  const marketPda = new PublicKey(pos.market_pda);
  const acct = await params.warden.readClient.fetchMarket(marketPda);
  if (!acct) throw new Error(`Market ${pos.market_pda} not found on Devnet.`);

  const st = marketState(acct);
  if (!st.resolved || !st.winner) {
    throw new Error(`Market ${pos.market_pda} is not resolved on-chain yet.`);
  }
  const winningSide = st.winner === 'yes' ? 'YES' : 'NO';
  if (winningSide !== pos.side) {
    throw new Error(`Position side ${pos.side} lost (winning side is ${winningSide}).`);
  }

  const yesMint = params.warden.readClient.yesMint(marketPda);
  const noMint = params.warden.readClient.noMint(marketPda);
  const preIxs: TransactionInstruction[] = [
    acct.collateralMint,
    yesMint,
    noMint,
  ].map((mint) => {
    const ata = getAssociatedTokenAddressSync(
      mint,
      userPubkey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    return createAssociatedTokenAccountIdempotentInstruction(
      userPubkey,
      ata,
      userPubkey,
      mint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
  });

  const claimIx = await params.warden.readClient.ix.claimWinnings({
    signer: userPubkey,
    market: marketPda,
    collateralMint: acct.collateralMint,
  });

  const built = await compileInstructionsToV0Tx({
    connection: params.warden.connection,
    payer: userPubkey,
    instructions: [...preIxs, claimIx],
    computeUnitLimit: PM_AMM_HEAVY_COMPUTE_UNITS,
  });

  let simulationOk = false;
  let simulationWarning: string | null = null;
  try {
    const sim = await params.warden.connection.simulateTransaction(built.tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    if (sim.value.err) {
      simulationWarning = `Claim simulation note: ${JSON.stringify(sim.value.err)}`;
    } else {
      simulationOk = true;
    }
  } catch (err) {
    simulationWarning = `Claim simulation skipped: ${err instanceof Error ? err.message : String(err)}`;
  }

  return {
    positionId: pos.id,
    marketPda: pos.market_pda,
    estimatedPayoutUsdc: pos.shares,
    serializedTx: Buffer.from(built.tx.serialize()).toString('base64'),
    recentBlockhash: built.recentBlockhash,
    simulationOk,
    simulationWarning,
  };
}
