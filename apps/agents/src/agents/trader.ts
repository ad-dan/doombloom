import type { MetaTransaction } from '@bloxchain/sdk';
import {
  SEPOLIA_ADDRESSES,
  doomBloomMarketSimAbi,
  type AgentEventType,
  type ScoutMarketPick,
} from '@doomorbloom/shared';
import {
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  getAddress,
  isHex,
  keccak256,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  createGovernedAccountClients,
  signGuardedMetaTx,
} from '../lib/bloxchain.js';
import { appendAgentLog } from '../lib/supabase.js';
import { getUniswapSwapCalldata } from '../lib/uniswap.js';

export type MetaTxBroadcaster = (params: {
  eventType: AgentEventType;
  message: string;
  signedMetaTx: MetaTransaction;
  metadata?: Record<string, unknown>;
}) => Promise<{ txHash: Hex; receipt: TransactionReceipt }>;

export interface ExecuteDepositSwapAndCreditInput {
  publicClient: PublicClient;
  bloxchainAccount: Address;
  depositId: Hex;
  userAddress: Address;
  depositToken: Address;
  depositAmountRaw: bigint;
  tokenSymbol: string;
  tokenDecimals: number;
  broadcastMetaTx: MetaTxBroadcaster;
}

export interface ExecuteDepositSwapAndCreditResult {
  swapTxHash: Hex | null;
  creditTxHash: Hex;
  usdcCreditedRaw: bigint;
}

export interface ExecuteTraderPipelineInput {
  publicClient: PublicClient;
  bloxchainAccount: Address;
  thesisDbId: string;
  onchainThesisId: Hex;
  userAddress: Address;
  fundingSource?: 'wallet_balance' | 'legacy_deposit';
  depositToken?: Address;
  depositAmountRaw: bigint;
  approvedPicks: ScoutMarketPick[];
  existingSwapTxHash?: Hex | null;
  onSwapCompleted?: (swapTxHash: Hex) => Promise<void>;
  broadcastMetaTx: MetaTxBroadcaster;
}

export interface OpenedOnchainPosition {
  onchainPositionId: number;
  pick: ScoutMarketPick;
  entryPriceBps: number;
  collateralUsdc: number;
  shares: number;
}

export interface ExecuteTraderPipelineResult {
  swapTxHash: Hex | null;
  positionTxHash: Hex;
  usdcAllocatedRaw: bigint;
  openedPositions: OpenedOnchainPosition[];
}

function sliceParams(fullCalldata: Hex): Hex {
  return `0x${fullCalldata.slice(10)}` as Hex;
}

function toConditionBytes32(rawConditionId: string): Hex {
  if (isHex(rawConditionId) && rawConditionId.length === 66) {
    return rawConditionId;
  }
  return keccak256(toBytes(rawConditionId));
}

function splitCollateralByBps(totalRaw: bigint, picks: ScoutMarketPick[]): bigint[] {
  if (picks.length === 0) return [];
  const rawAllocations = picks.map((p) => (totalRaw * BigInt(p.weightBps)) / 10_000n);
  const sum = rawAllocations.reduce((acc, v) => acc + v, 0n);
  rawAllocations[0] += totalRaw - sum;
  return rawAllocations;
}

async function ensureBloxchainErc20Allowance(params: {
  publicClient: PublicClient;
  guardController: ReturnType<typeof createGovernedAccountClients>['guardController'];
  metaTxSigner: ReturnType<typeof createGovernedAccountClients>['metaTxSigner'];
  bloxchainAccount: Address;
  traderAddress: Address;
  traderPk: Hex;
  token: Address;
  spender: Address;
  requiredAmount: bigint;
  logMessage: string;
  broadcastMetaTx: MetaTxBroadcaster;
}): Promise<void> {
  const currentAllowance = (await params.publicClient.readContract({
    address: params.token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [params.bloxchainAccount, params.spender],
  })) as bigint;

  if (currentAllowance >= params.requiredAmount) return;

  const approveCalldata = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [params.spender, params.requiredAmount],
  });
  const signedApprove = await signGuardedMetaTx(
    params.publicClient,
    params.guardController,
    params.metaTxSigner,
    {
      accountAddress: params.bloxchainAccount,
      signerAddress: params.traderAddress,
      signerPrivateKey: params.traderPk,
      target: params.token,
      selector: toFunctionSelector('approve(address,uint256)'),
      executionParams: sliceParams(approveCalldata),
    },
  );
  await params.broadcastMetaTx({
    eventType: 'bloxchain_allowed',
    message: params.logMessage,
    signedMetaTx: signedApprove,
  });
}

async function swapDepositTokenToUsdc(params: {
  publicClient: PublicClient;
  guardController: ReturnType<typeof createGovernedAccountClients>['guardController'];
  metaTxSigner: ReturnType<typeof createGovernedAccountClients>['metaTxSigner'];
  bloxchainAccount: Address;
  traderAddress: Address;
  traderPk: Hex;
  uniswapKey: string;
  tokenIn: Address;
  tokenSymbol: string;
  tokenDecimals: number;
  amountInRaw: bigint;
  thesisDbId?: string | null;
  broadcastMetaTx: MetaTxBroadcaster;
}): Promise<{ swapTxHash: Hex; usdcReceivedRaw: bigint }> {
  const usdcAddress = getAddress(SEPOLIA_ADDRESSES.tokens.usdc);
  const quote = await getUniswapSwapCalldata({
    apiKey: params.uniswapKey,
    tokenIn: params.tokenIn,
    tokenOut: usdcAddress,
    amountRaw: params.amountInRaw,
    swapper: params.bloxchainAccount,
    slippageTolerance: 5,
  });

  await appendAgentLog({
    thesisId: params.thesisDbId ?? null,
    agentRole: 'trader',
    eventType: 'uniswap_swap',
    message: `Zoomer quoted Uniswap ${quote.routing} route (${formatUnits(
      params.amountInRaw,
      params.tokenDecimals,
    )} ${params.tokenSymbol} → ~${formatUnits(quote.expectedOutRaw, 6)} USDC) via ${quote.target}.`,
    metadata: {
      routing: quote.routing,
      swapTarget: quote.target,
      tokenIn: params.tokenIn,
      tokenOut: usdcAddress,
      amountInRaw: params.amountInRaw.toString(),
      expectedOutRaw: quote.expectedOutRaw.toString(),
    },
  });

  await ensureBloxchainErc20Allowance({
    publicClient: params.publicClient,
    guardController: params.guardController,
    metaTxSigner: params.metaTxSigner,
    bloxchainAccount: params.bloxchainAccount,
    traderAddress: params.traderAddress,
    traderPk: params.traderPk,
    token: params.tokenIn,
    spender: quote.target,
    requiredAmount: params.amountInRaw,
    logMessage: `Bloxchain GuardController approved ${params.tokenSymbol} spend for Uniswap proxy ${quote.target}.`,
    broadcastMetaTx: params.broadcastMetaTx,
  });

  const usdcBefore = (await params.publicClient.readContract({
    address: usdcAddress,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [params.bloxchainAccount],
  })) as bigint;

  const swapSelector = quote.data.slice(0, 10) as Hex;
  const signedSwap = await signGuardedMetaTx(
    params.publicClient,
    params.guardController,
    params.metaTxSigner,
    {
      accountAddress: params.bloxchainAccount,
      signerAddress: params.traderAddress,
      signerPrivateKey: params.traderPk,
      target: quote.target,
      value: quote.value,
      selector: swapSelector,
      executionParams: sliceParams(quote.data),
    },
  );
  const swapExec = await params.broadcastMetaTx({
    eventType: 'uniswap_swap',
    message: `Zoomer executed Bloxchain-guarded Uniswap swap (${params.tokenSymbol} → Sepolia USDC).`,
    signedMetaTx: signedSwap,
    metadata: { swapTarget: quote.target, routing: quote.routing },
  });

  const usdcAfter = (await params.publicClient.readContract({
    address: usdcAddress,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [params.bloxchainAccount],
  })) as bigint;

  const acquired = usdcAfter > usdcBefore ? usdcAfter - usdcBefore : 0n;
  let usdcReceivedRaw = acquired > 0n ? acquired : quote.expectedOutRaw;
  if (usdcReceivedRaw === 0n || usdcAfter < usdcReceivedRaw) {
    usdcReceivedRaw = usdcAfter;
  }
  if (usdcReceivedRaw === 0n) {
    throw new Error('Bloxchain account received 0 USDC after Uniswap swap');
  }

  return { swapTxHash: swapExec.txHash, usdcReceivedRaw };
}

/**
 * Converts a user's deposited token (if non-USDC) to Sepolia USDC via Uniswap, then credits
 * the user's withdrawable balance inside `DoomBloomMarketSim` via Bloxchain GuardController.
 */
export async function executeDepositSwapAndCredit(
  input: ExecuteDepositSwapAndCreditInput,
): Promise<ExecuteDepositSwapAndCreditResult> {
  const traderPk = process.env.TRADER_PRIVATE_KEY?.trim() as Hex | undefined;
  if (!traderPk) throw new Error('Missing TRADER_PRIVATE_KEY');

  const traderAccount = privateKeyToAccount(traderPk);
  const bloxchainAccount = getAddress(input.bloxchainAccount);
  const usdcAddress = getAddress(SEPOLIA_ADDRESSES.tokens.usdc);
  const marketSimAddress = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim);
  const depositToken = getAddress(input.depositToken);

  const { guardController, metaTxSigner } = createGovernedAccountClients({
    publicClient: input.publicClient,
    accountAddress: bloxchainAccount,
    readAs: traderAccount.address,
  });

  let swapTxHash: Hex | null = null;
  let usdcToCredit = input.depositAmountRaw;

  if (depositToken.toLowerCase() !== usdcAddress.toLowerCase()) {
    const uniswapKey = process.env.UNISWAP_API_KEY?.trim();
    if (!uniswapKey) throw new Error('Missing UNISWAP_API_KEY');

    const swapped = await swapDepositTokenToUsdc({
      publicClient: input.publicClient,
      guardController,
      metaTxSigner,
      bloxchainAccount,
      traderAddress: traderAccount.address,
      traderPk,
      uniswapKey,
      tokenIn: depositToken,
      tokenSymbol: input.tokenSymbol,
      tokenDecimals: input.tokenDecimals,
      amountInRaw: input.depositAmountRaw,
      broadcastMetaTx: input.broadcastMetaTx,
    });
    swapTxHash = swapped.swapTxHash;
    usdcToCredit = swapped.usdcReceivedRaw;
  }

  await ensureBloxchainErc20Allowance({
    publicClient: input.publicClient,
    guardController,
    metaTxSigner,
    bloxchainAccount,
    traderAddress: traderAccount.address,
    traderPk,
    token: usdcAddress,
    spender: marketSimAddress,
    requiredAmount: usdcToCredit,
    logMessage: `Bloxchain GuardController approved ${formatUnits(usdcToCredit, 6)} USDC to credit user wallet.`,
    broadcastMetaTx: input.broadcastMetaTx,
  });

  const creditSelector = toFunctionSelector('creditUserBalance(address,bytes32,uint256)');
  const creditCalldata = encodeFunctionData({
    abi: doomBloomMarketSimAbi,
    functionName: 'creditUserBalance',
    args: [getAddress(input.userAddress), input.depositId, usdcToCredit],
  });

  const signedCredit = await signGuardedMetaTx(
    input.publicClient,
    guardController,
    metaTxSigner,
    {
      accountAddress: bloxchainAccount,
      signerAddress: traderAccount.address,
      signerPrivateKey: traderPk,
      target: marketSimAddress,
      selector: creditSelector,
      executionParams: sliceParams(creditCalldata),
    },
  );

  const creditExec = await input.broadcastMetaTx({
    eventType: 'wallet_deposit',
    message: `Credited $${formatUnits(usdcToCredit, 6)} USDC to ${input.userAddress.slice(0, 8)}… wallet via Bloxchain GuardController.`,
    signedMetaTx: signedCredit,
    metadata: {
      userAddress: getAddress(input.userAddress),
      depositId: input.depositId,
      usdcCredited: Number(formatUnits(usdcToCredit, 6)),
    },
  });

  return {
    swapTxHash,
    creditTxHash: creditExec.txHash,
    usdcCreditedRaw: usdcToCredit,
  };
}

/**
 * Zoomer (`trader`): opens `DoomBloomMarketSim` positions either from the user's credited
 * USD wallet balance (`openPositionsFromBalance`) or via legacy deposit-and-swap flow.
 */
export async function executeTraderPipeline(
  input: ExecuteTraderPipelineInput,
): Promise<ExecuteTraderPipelineResult> {
  const traderPk = process.env.TRADER_PRIVATE_KEY?.trim() as Hex | undefined;
  if (!traderPk) throw new Error('Missing TRADER_PRIVATE_KEY');

  const traderAccount = privateKeyToAccount(traderPk);
  const bloxchainAccount = getAddress(input.bloxchainAccount);
  const wethAddress = getAddress(SEPOLIA_ADDRESSES.tokens.weth);
  const usdcAddress = getAddress(SEPOLIA_ADDRESSES.tokens.usdc);
  const marketSimAddress = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim);
  const fundingSource = input.fundingSource ?? 'wallet_balance';

  const { guardController, metaTxSigner } = createGovernedAccountClients({
    publicClient: input.publicClient,
    accountAddress: bloxchainAccount,
    readAs: traderAccount.address,
  });

  let swapTxHash: Hex | null = null;
  let usdcToAllocate = input.depositAmountRaw;

  if (fundingSource === 'legacy_deposit') {
    if (!input.depositToken) throw new Error('Legacy deposit missing depositToken');
    const depositToken = getAddress(input.depositToken);

    if (depositToken.toLowerCase() === wethAddress.toLowerCase()) {
      if (input.existingSwapTxHash) {
        swapTxHash = input.existingSwapTxHash;
        const swapReceipt = await input.publicClient.getTransactionReceipt({
          hash: input.existingSwapTxHash,
        });
        let receivedFromSwap = 0n;
        for (const log of swapReceipt.logs) {
          if (log.address.toLowerCase() !== usdcAddress.toLowerCase()) continue;
          try {
            const decoded = decodeEventLog({
              abi: erc20Abi,
              data: log.data,
              topics: log.topics,
            });
            if (
              decoded.eventName === 'Transfer' &&
              decoded.args.to.toLowerCase() === bloxchainAccount.toLowerCase()
            ) {
              receivedFromSwap += decoded.args.value;
            }
          } catch {
            // ignore unrelated logs
          }
        }
        const usdcBal = (await input.publicClient.readContract({
          address: usdcAddress,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [bloxchainAccount],
        })) as bigint;
        usdcToAllocate =
          receivedFromSwap > 0n && receivedFromSwap <= usdcBal ? receivedFromSwap : usdcBal;
        if (usdcToAllocate === 0n) {
          throw new Error('Bloxchain account has 0 USDC available to resume thesis');
        }
      } else {
        const uniswapKey = process.env.UNISWAP_API_KEY?.trim();
        if (!uniswapKey) throw new Error('Missing UNISWAP_API_KEY');
        const swapped = await swapDepositTokenToUsdc({
          publicClient: input.publicClient,
          guardController,
          metaTxSigner,
          bloxchainAccount,
          traderAddress: traderAccount.address,
          traderPk,
          uniswapKey,
          tokenIn: wethAddress,
          tokenSymbol: 'WETH',
          tokenDecimals: 18,
          amountInRaw: input.depositAmountRaw,
          thesisDbId: input.thesisDbId,
          broadcastMetaTx: input.broadcastMetaTx,
        });
        swapTxHash = swapped.swapTxHash;
        usdcToAllocate = swapped.usdcReceivedRaw;
        await input.onSwapCompleted?.(swapTxHash);
      }
    } else if (depositToken.toLowerCase() !== usdcAddress.toLowerCase()) {
      throw new Error(`Unsupported deposit token: ${depositToken}`);
    }

    await ensureBloxchainErc20Allowance({
      publicClient: input.publicClient,
      guardController,
      metaTxSigner,
      bloxchainAccount,
      traderAddress: traderAccount.address,
      traderPk,
      token: usdcAddress,
      spender: marketSimAddress,
      requiredAmount: usdcToAllocate,
      logMessage: `Bloxchain GuardController approved ${formatUnits(usdcToAllocate, 6)} USDC for DoomBloomMarketSim.`,
      broadcastMetaTx: input.broadcastMetaTx,
    });
  } else {
    const onchainUserBal = (await input.publicClient.readContract({
      address: marketSimAddress,
      abi: doomBloomMarketSimAbi,
      functionName: 'userBalanceOf',
      args: [getAddress(input.userAddress)],
    })) as bigint;
    if (onchainUserBal < usdcToAllocate) {
      throw new Error(
        `On-chain wallet balance ($${formatUnits(onchainUserBal, 6)}) is less than $${formatUnits(usdcToAllocate, 6)}`,
      );
    }
  }

  const rawSplits = splitCollateralByBps(usdcToAllocate, input.approvedPicks);
  const nonZeroLegs = input.approvedPicks
    .map((pick, idx) => ({ pick, collateralRaw: rawSplits[idx] }))
    .filter((leg) => leg.collateralRaw > 0n);

  if (nonZeroLegs.length === 0) {
    throw new Error('Allocated USDC amount too small to open any position');
  }

  const bets = nonZeroLegs.map(({ pick, collateralRaw }) => {
    const entryPriceBps = Math.min(9900, Math.max(100, Math.round(pick.entryPrice * 10_000)));
    return {
      conditionId: toConditionBytes32(pick.conditionId),
      question: pick.question,
      isYes: pick.side === 'YES',
      entryPriceBps,
      collateralAmount: collateralRaw,
    };
  });

  const MAX_BETS_PER_TX = 2;
  const openFnName =
    fundingSource === 'wallet_balance' ? 'openPositionsFromBalance' : 'openPositions';
  const openSelector = toFunctionSelector(
    `${openFnName}(bytes32,address,(bytes32,string,bool,uint16,uint256)[])`,
  );

  const openedEvents: Array<{
    positionId: bigint;
    shares: bigint;
    collateralAmount: bigint;
    entryPriceBps: number;
  }> = [];
  let lastPositionTxHash: Hex | null = null;
  const totalBatches = Math.ceil(bets.length / MAX_BETS_PER_TX);

  for (let start = 0; start < bets.length; start += MAX_BETS_PER_TX) {
    const betChunk = bets.slice(start, start + MAX_BETS_PER_TX);
    const batchNumber = Math.floor(start / MAX_BETS_PER_TX) + 1;
    const batchUsdcRaw = betChunk.reduce((sum, b) => sum + b.collateralAmount, 0n);

    const openCalldata = encodeFunctionData({
      abi: doomBloomMarketSimAbi,
      functionName: openFnName,
      args: [input.onchainThesisId, getAddress(input.userAddress), betChunk],
    });

    const signedOpenPositions = await signGuardedMetaTx(
      input.publicClient,
      guardController,
      metaTxSigner,
      {
        accountAddress: bloxchainAccount,
        signerAddress: traderAccount.address,
        signerPrivateKey: traderPk,
        target: marketSimAddress,
        selector: openSelector,
        executionParams: sliceParams(openCalldata),
      },
    );

    const openExec = await input.broadcastMetaTx({
      eventType: 'bloxchain_allowed',
      message: `Zoomer & Boomer opened ${betChunk.length} simulated position${
        betChunk.length === 1 ? '' : 's'
      }${totalBatches > 1 ? ` (batch ${batchNumber}/${totalBatches})` : ''} ($${formatUnits(
        batchUsdcRaw,
        6,
      )} USDC) via Bloxchain GuardController.`,
      signedMetaTx: signedOpenPositions,
      metadata: {
        marketSim: marketSimAddress,
        fundingSource,
        betCount: betChunk.length,
        batchNumber,
        totalBatches,
        usdcAllocated: Number(formatUnits(batchUsdcRaw, 6)),
      },
    });

    lastPositionTxHash = openExec.txHash;

    for (const log of openExec.receipt.logs) {
      if (log.address.toLowerCase() !== marketSimAddress.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({
          abi: doomBloomMarketSimAbi,
          data: log.data,
          topics: log.topics,
        });
        if (decoded.eventName === 'PositionOpened') {
          openedEvents.push({
            positionId: decoded.args.positionId,
            shares: decoded.args.shares,
            collateralAmount: decoded.args.collateralAmount,
            entryPriceBps: Number(decoded.args.entryPriceBps),
          });
        }
      } catch {
        // ignore unrelated logs
      }
    }
  }

  if (!lastPositionTxHash) {
    throw new Error('No position batches were executed');
  }

  const openedPositions: OpenedOnchainPosition[] = nonZeroLegs.map((leg, idx) => {
    const ev = openedEvents[idx];
    const collateralUsdc = Number(formatUnits(ev ? ev.collateralAmount : leg.collateralRaw, 6));
    const entryPriceBps = ev ? ev.entryPriceBps : bets[idx].entryPriceBps;
    const shares = ev
      ? Number(formatUnits(ev.shares, 6))
      : collateralUsdc * (10_000 / entryPriceBps);

    return {
      onchainPositionId: ev ? Number(ev.positionId) : 0,
      pick: leg.pick,
      entryPriceBps,
      collateralUsdc,
      shares,
    };
  });

  return {
    swapTxHash,
    positionTxHash: lastPositionTxHash,
    usdcAllocatedRaw: usdcToAllocate,
    openedPositions,
  };
}
