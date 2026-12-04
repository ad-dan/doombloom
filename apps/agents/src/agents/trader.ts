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

export interface ExecuteTraderPipelineInput {
  publicClient: PublicClient;
  bloxchainAccount: Address;
  thesisDbId: string;
  onchainThesisId: Hex;
  userAddress: Address;
  depositToken: Address;
  depositAmountRaw: bigint;
  approvedPicks: ScoutMarketPick[];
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

/**
 * Tradoor (`trader`): converts deposit token via Uniswap Trading API (if WETH),
 * encodes `DoomBloomMarketSim.openPositions`, and signs Bloxchain `MetaTransactionSigner` payloads.
 */
export async function executeTraderPipeline(
  input: ExecuteTraderPipelineInput,
): Promise<ExecuteTraderPipelineResult> {
  const traderPk = process.env.TRADER_PRIVATE_KEY?.trim() as Hex | undefined;
  const uniswapKey = process.env.UNISWAP_API_KEY?.trim();
  if (!traderPk) throw new Error('Missing TRADER_PRIVATE_KEY');
  if (!uniswapKey) throw new Error('Missing UNISWAP_API_KEY');

  const traderAccount = privateKeyToAccount(traderPk);
  const bloxchainAccount = getAddress(input.bloxchainAccount);
  const wethAddress = getAddress(SEPOLIA_ADDRESSES.tokens.weth);
  const usdcAddress = getAddress(SEPOLIA_ADDRESSES.tokens.usdc);
  const marketSimAddress = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim);
  const depositToken = getAddress(input.depositToken);

  const { guardController, metaTxSigner } = createGovernedAccountClients({
    publicClient: input.publicClient,
    accountAddress: bloxchainAccount,
    readAs: traderAccount.address,
  });

  let swapTxHash: Hex | null = null;
  let usdcToAllocate = input.depositAmountRaw;

  if (depositToken.toLowerCase() === wethAddress.toLowerCase()) {
    // 1. Quote WETH -> Sepolia USDC with x-permit2-disabled: true
    const quote = await getUniswapSwapCalldata({
      apiKey: uniswapKey,
      tokenIn: wethAddress,
      tokenOut: usdcAddress,
      amountRaw: input.depositAmountRaw,
      swapper: bloxchainAccount,
      slippageTolerance: 5,
    });

    await appendAgentLog({
      thesisId: input.thesisDbId,
      agentRole: 'trader',
      eventType: 'uniswap_swap',
      message: `Tradoor quoted Uniswap ${quote.routing} route (${formatUnits(
        input.depositAmountRaw,
        18,
      )} WETH → ~${formatUnits(quote.expectedOutRaw, 6)} USDC) via ${quote.target}.`,
      metadata: {
        routing: quote.routing,
        swapTarget: quote.target,
        tokenIn: wethAddress,
        tokenOut: usdcAddress,
        amountInRaw: input.depositAmountRaw.toString(),
        expectedOutRaw: quote.expectedOutRaw.toString(),
      },
    });

    // 2. Ensure WETH allowance for swap target
    const currentWethAllowance = (await input.publicClient.readContract({
      address: wethAddress,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [bloxchainAccount, quote.target],
    })) as bigint;

    if (currentWethAllowance < input.depositAmountRaw) {
      const approveWethCalldata = encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [quote.target, input.depositAmountRaw],
      });
      const signedApproveWeth = await signGuardedMetaTx(
        input.publicClient,
        guardController,
        metaTxSigner,
        {
          accountAddress: bloxchainAccount,
          signerAddress: traderAccount.address,
          signerPrivateKey: traderPk,
          target: wethAddress,
          selector: toFunctionSelector('approve(address,uint256)'),
          executionParams: sliceParams(approveWethCalldata),
        },
      );
      await input.broadcastMetaTx({
        eventType: 'bloxchain_allowed',
        message: `Bloxchain GuardController approved WETH spend for Uniswap proxy ${quote.target}.`,
        signedMetaTx: signedApproveWeth,
      });
    }

    const usdcBefore = (await input.publicClient.readContract({
      address: usdcAddress,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [bloxchainAccount],
    })) as bigint;

    // 3. Sign & broadcast Uniswap swap through Bloxchain GuardController
    const swapSelector = quote.data.slice(0, 10) as Hex;
    const signedSwap = await signGuardedMetaTx(
      input.publicClient,
      guardController,
      metaTxSigner,
      {
        accountAddress: bloxchainAccount,
        signerAddress: traderAccount.address,
        signerPrivateKey: traderPk,
        target: quote.target,
        value: quote.value,
        selector: swapSelector,
        executionParams: sliceParams(quote.data),
      },
    );
    const swapExec = await input.broadcastMetaTx({
      eventType: 'uniswap_swap',
      message: `Tradoor executed Bloxchain-guarded Uniswap swap (WETH → Sepolia USDC).`,
      signedMetaTx: signedSwap,
      metadata: { swapTarget: quote.target, routing: quote.routing },
    });
    swapTxHash = swapExec.txHash;

    const usdcAfter = (await input.publicClient.readContract({
      address: usdcAddress,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [bloxchainAccount],
    })) as bigint;

    const acquired = usdcAfter > usdcBefore ? usdcAfter - usdcBefore : 0n;
    usdcToAllocate = acquired > 0n ? acquired : quote.expectedOutRaw;
    if (usdcToAllocate === 0n || usdcAfter < usdcToAllocate) {
      usdcToAllocate = usdcAfter;
    }
    if (usdcToAllocate === 0n) {
      throw new Error('Bloxchain account has 0 USDC after Uniswap swap');
    }
  } else if (depositToken.toLowerCase() !== usdcAddress.toLowerCase()) {
    throw new Error(`Unsupported deposit token: ${depositToken}`);
  }

  // 4. Ensure USDC allowance to DoomBloomMarketSim
  const currentUsdcAllowance = (await input.publicClient.readContract({
    address: usdcAddress,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [bloxchainAccount, marketSimAddress],
  })) as bigint;

  if (currentUsdcAllowance < usdcToAllocate) {
    const approveUsdcCalldata = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [marketSimAddress, usdcToAllocate],
    });
    const signedApproveUsdc = await signGuardedMetaTx(
      input.publicClient,
      guardController,
      metaTxSigner,
      {
        accountAddress: bloxchainAccount,
        signerAddress: traderAccount.address,
        signerPrivateKey: traderPk,
        target: usdcAddress,
        selector: toFunctionSelector('approve(address,uint256)'),
        executionParams: sliceParams(approveUsdcCalldata),
      },
    );
    await input.broadcastMetaTx({
      eventType: 'bloxchain_allowed',
      message: `Bloxchain GuardController approved ${formatUnits(
        usdcToAllocate,
        6,
      )} USDC for DoomBloomMarketSim.`,
      signedMetaTx: signedApproveUsdc,
    });
  }

  // 5. Encode DoomBloomMarketSim.openPositions(...)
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

  const openPositionsCalldata = encodeFunctionData({
    abi: doomBloomMarketSimAbi,
    functionName: 'openPositions',
    args: [input.onchainThesisId, getAddress(input.userAddress), bets],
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
      selector: toFunctionSelector(
        'openPositions(bytes32,address,(bytes32,string,bool,uint16,uint256)[])',
      ),
      executionParams: sliceParams(openPositionsCalldata),
    },
  );

  const openExec = await input.broadcastMetaTx({
    eventType: 'bloxchain_allowed',
    message: `Tradoor & Watchoor opened ${bets.length} simulated positions (${formatUnits(
      usdcToAllocate,
      6,
    )} USDC) via Bloxchain GuardController.`,
    signedMetaTx: signedOpenPositions,
    metadata: {
      marketSim: marketSimAddress,
      betCount: bets.length,
      usdcAllocated: Number(formatUnits(usdcToAllocate, 6)),
    },
  });

  // 6. Extract on-chain PositionOpened events
  const openedEvents: Array<{ positionId: bigint; shares: bigint; collateralAmount: bigint; entryPriceBps: number }> = [];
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
    positionTxHash: openExec.txHash,
    usdcAllocatedRaw: usdcToAllocate,
    openedPositions,
  };
}
