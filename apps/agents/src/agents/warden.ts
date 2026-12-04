import { randomUUID } from 'node:crypto';
import { ABIS, GUARD_CONTROLLER_OPERATION_TYPES, explainError } from '@bloxchain/sdk';
import {
  PROTOCOL_MIN_BET_USD,
  SEPOLIA_ADDRESSES,
  SUPPORTED_DEPOSIT_ASSETS,
  doomBloomDepositGatewayAbi,
  doomBloomMarketSimAbi,
  findSupportedAssetByAddress,
  findSupportedAssetBySymbol,
  type AgentEventType,
  type PositionRecord,
  type ThesisRecord,
  type ThesisStance,
  type WalletAccountRecord,
  type WalletSummaryResponse,
  type WalletTransactionRecord,
} from '@doomorbloom/shared';
import {
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  getAddress,
  keccak256,
  parseAbiItem,
  parseUnits,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  DOOMBLOOM_COMBINED_ERROR_ABI,
  createGovernedAccountClients,
  createSepoliaPublicClient,
  createSepoliaWalletClient,
  executeSignedMetaTxAsBroadcaster,
  waitForSignerNonce,
} from '../lib/bloxchain.js';
import { submitErc8004ReputationFeedback } from '../lib/erc8004.js';
import { fetchLiveMarketQuote } from '../lib/polymarket.js';
import {
  appendAgentLog,
  creditWalletBalance,
  debitWalletWithdrawal,
  ensureWalletAccount,
  finalizeBetDebit,
  getOpenPositions,
  getPositionById,
  getPositionsByThesisId,
  getThesisById,
  getThesisByOnchainId,
  getThesisSwapTxHash,
  getWalletTransactions,
  getWalletTxByDepositId,
  getWalletTxByHashAndType,
  insertPositions,
  insertWalletTransaction,
  lockWalletBalanceForBet,
  markPositionSettled,
  refundLockedBet,
  syncWalletAvailableFromChain,
  updatePositionPrice,
  updateThesis,
  updateWalletLimits,
  updateWalletTransaction,
  upsertThesis,
} from '../lib/supabase.js';
import { TopicCatalogService, getTopicRefreshIntervalMs } from '../lib/topics.js';
import { getUniswapSwapCalldata } from '../lib/uniswap.js';
import { runCritic } from './critic.js';
import { runScout } from './scout.js';
import {
  executeDepositSwapAndCredit,
  executeTraderPipeline,
  type MetaTxBroadcaster,
} from './trader.js';

const THESIS_DEPOSITED_EVENT = parseAbiItem(
  'event ThesisDeposited(bytes32 indexed thesisId, address indexed user, string topic, bool isDoom, address indexed token, uint256 amount)',
);

const WALLET_DEPOSITED_EVENT = parseAbiItem(
  'event WalletDeposited(bytes32 indexed depositId, address indexed user, address indexed token, uint256 amount)',
);

const WALLET_WITHDRAWN_EVENT = parseAbiItem(
  'event WalletWithdrawn(address indexed user, address indexed recipient, uint256 amount)',
);

export interface DepositThesisPayload {
  onchainThesisId: Hex;
  userAddress: Address;
  topic: string;
  stance: ThesisStance;
  depositToken: Address;
  depositAmountRaw: bigint;
  depositTxHash: Hex;
}

export interface WalletDepositPayload {
  depositId: Hex;
  userAddress: Address;
  token: Address;
  amountRaw: bigint;
  depositTxHash: Hex;
}

export class ClosePositionError extends Error {
  readonly status: 400 | 403 | 404 | 409;

  constructor(message: string, status: 400 | 403 | 404 | 409 = 400) {
    super(message);
    this.name = 'ClosePositionError';
    this.status = status;
  }
}

export interface PlaceWalletBetInput {
  userAddress: Address;
  topic: string;
  stance: ThesisStance;
  amountUsd: number;
}

/**
 * Boomer (`warden`):
 * - Broadcasts `trader`'s signed meta-txs via Bloxchain `BROADCASTER_ROLE`
 * - Processes Wallet deposits (swapping non-USDC crypto to USDC & crediting `DoomBloomMarketSim`)
 * - Executes `$`-denominated wallet bets (`openPositionsFromBalance`) enforcing user min/max limits
 * - Watches on-chain deposit/withdrawal events on Sepolia
 * - Runs 60s mark-to-market ticker + auto-settles closed markets & posts ERC-8004 reputation
 */
export class WardenService {
  readonly publicClient: PublicClient;
  readonly wardenWallet: WalletClient;
  readonly traderWallet: WalletClient;
  readonly wardenAddress: Address;
  readonly traderAddress: Address;
  readonly bloxchainAccount: Address;
  private readonly wardenPk: Hex;
  private readonly traderPk: Hex;
  private executionChain: Promise<void> = Promise.resolve();
  private inFlightTheses = new Map<
    string,
    Promise<{
      thesis: ThesisRecord;
      positions: PositionRecord[];
      alreadyProcessed: boolean;
    }>
  >();
  private inFlightDeposits = new Map<string, Promise<WalletTransactionRecord>>();
  private depositTimer: NodeJS.Timeout | null = null;
  private tickerTimer: NodeJS.Timeout | null = null;
  private topicTimer: NodeJS.Timeout | null = null;
  private lastScannedBlock: bigint | null = null;
  readonly topicCatalog = new TopicCatalogService();

  constructor() {
    const rpcUrl = process.env.SEPOLIA_RPC_URL?.trim();
    const wardenPk = process.env.WARDEN_PRIVATE_KEY?.trim() as Hex | undefined;
    const traderPk = process.env.TRADER_PRIVATE_KEY?.trim() as Hex | undefined;
    const bloxAddr =
      process.env.BLOXCHAIN_ACCOUNT_ADDRESS?.trim() ||
      SEPOLIA_ADDRESSES.contracts.bloxchainAccount;

    if (!rpcUrl) throw new Error('Missing SEPOLIA_RPC_URL');
    if (!wardenPk) throw new Error('Missing WARDEN_PRIVATE_KEY');
    if (!traderPk) throw new Error('Missing TRADER_PRIVATE_KEY');
    if (!bloxAddr) throw new Error('Missing BLOXCHAIN_ACCOUNT_ADDRESS');

    this.wardenPk = wardenPk;
    this.traderPk = traderPk;
    this.publicClient = createSepoliaPublicClient(rpcUrl);
    this.wardenWallet = createSepoliaWalletClient(rpcUrl, wardenPk);
    this.traderWallet = createSepoliaWalletClient(rpcUrl, traderPk);
    this.wardenAddress = privateKeyToAccount(wardenPk).address;
    this.traderAddress = privateKeyToAccount(traderPk).address;
    this.bloxchainAccount = getAddress(bloxAddr);
  }

  private withExecutionLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.executionChain.then(fn, fn);
    this.executionChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private createBroadcaster(thesisId: string | null = null): MetaTxBroadcaster {
    const { guardController } = createGovernedAccountClients({
      publicClient: this.publicClient,
      walletClient: this.wardenWallet,
      accountAddress: this.bloxchainAccount,
      readAs: this.traderAddress,
    });

    return async ({ eventType, message, signedMetaTx, metadata }) => {
      const prevNonce = await guardController.getSignerNonce(
        this.traderAddress,
        this.traderAddress,
      );
      const { txHash, receipt } = await executeSignedMetaTxAsBroadcaster(
        guardController,
        signedMetaTx,
        this.wardenAddress,
      );
      await waitForSignerNonce(
        guardController,
        this.traderAddress,
        prevNonce + 1n,
        this.traderAddress,
      );
      await appendAgentLog({
        thesisId,
        agentRole: 'warden',
        eventType,
        message,
        txHash,
        metadata: {
          ...metadata,
          signer: this.traderAddress,
          broadcaster: this.wardenAddress,
        },
      });
      return { txHash, receipt };
    };
  }

  /**
   * Returns complete Wallet tab state (DB account + on-chain MarketSim balance + ledger).
   */
  async getWalletSummary(userAddressRaw: string): Promise<WalletSummaryResponse> {
    const userAddress = getAddress(userAddressRaw);
    const marketSimAddress = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim);

    const [onchainBalanceRaw, initialAccount, transactions] = await Promise.all([
      this.publicClient.readContract({
        address: marketSimAddress,
        abi: doomBloomMarketSimAbi,
        functionName: 'userBalanceOf',
        args: [userAddress],
      }) as Promise<bigint>,
      ensureWalletAccount(userAddress),
      getWalletTransactions(userAddress, 40),
    ]);

    const hasPendingDepositOrWithdrawal = transactions.some(
      (tx) =>
        (tx.type === 'deposit' || tx.type === 'withdrawal') &&
        (tx.status === 'pending' || tx.status === 'swapping' || tx.status === 'confirming'),
    );

    const account: WalletAccountRecord =
      !hasPendingDepositOrWithdrawal &&
      initialAccount.available_usdc_raw + initialAccount.locked_usdc_raw !== Number(onchainBalanceRaw)
        ? await syncWalletAvailableFromChain({ userAddress, onchainBalanceRaw: onchainBalanceRaw })
        : initialAccount;

    const availableUsd = account.available_usdc_raw / 1_000_000;
    const lockedUsd = account.locked_usdc_raw / 1_000_000;
    const onchainUsd = Number(formatUnits(onchainBalanceRaw, 6));
    const withdrawableUsd = Math.max(0, Math.min(availableUsd, onchainUsd));

    return {
      account,
      onchainBalanceUsdcRaw: onchainBalanceRaw.toString(),
      availableUsd,
      lockedUsd,
      withdrawableUsd,
      protocolMinBetUsd: PROTOCOL_MIN_BET_USD,
      supportedAssets: [...SUPPORTED_DEPOSIT_ASSETS],
      transactions,
    };
  }

  /**
   * Updates a user's preferred min/max bet size in USD.
   */
  async setUserBetLimits(params: {
    userAddress: Address;
    minBetUsd: number | null;
    maxBetUsd: number | null;
  }): Promise<WalletAccountRecord> {
    const min = params.minBetUsd;
    const max = params.maxBetUsd;

    if (min !== null) {
      if (!Number.isFinite(min) || min < PROTOCOL_MIN_BET_USD) {
        throw new Error(`Minimum bet must be at least $${PROTOCOL_MIN_BET_USD.toFixed(2)}`);
      }
    }
    if (max !== null) {
      if (!Number.isFinite(max) || max < PROTOCOL_MIN_BET_USD) {
        throw new Error(`Maximum bet must be at least $${PROTOCOL_MIN_BET_USD.toFixed(2)}`);
      }
    }
    if (min !== null && max !== null && max < min) {
      throw new Error('Maximum bet size cannot be less than minimum bet size');
    }

    return updateWalletLimits({
      userAddress: params.userAddress,
      minBetUsd: min,
      maxBetUsd: max,
    });
  }

  /**
   * Quotes how much USD/USDC a deposit token amount will credit via Uniswap.
   */
  async quoteDepositInUsd(symbol: string, amountInput: string): Promise<{
    symbol: string;
    estimatedUsd: number;
    estimatedUsdcRaw: string;
    source: 'direct' | 'uniswap';
  }> {
    const asset = findSupportedAssetBySymbol(symbol);
    if (!asset) {
      throw new Error(`Unsupported cryptocurrency: ${symbol}`);
    }
    const raw = parseUnits(amountInput.trim(), asset.decimals);
    if (raw <= 0n) {
      throw new Error('Amount must be greater than zero');
    }

    if (!asset.swapToUsdc) {
      return {
        symbol: asset.symbol,
        estimatedUsd: Number(formatUnits(raw, 6)),
        estimatedUsdcRaw: raw.toString(),
        source: 'direct',
      };
    }

    const uniswapKey = process.env.UNISWAP_API_KEY?.trim();
    if (!uniswapKey) {
      throw new Error('Missing UNISWAP_API_KEY for deposit conversion quote');
    }

    const quote = await getUniswapSwapCalldata({
      apiKey: uniswapKey,
      tokenIn: asset.address,
      tokenOut: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
      amountRaw: raw,
      swapper: this.bloxchainAccount,
      slippageTolerance: 5,
    });

    return {
      symbol: asset.symbol,
      estimatedUsd: Number(formatUnits(quote.expectedOutRaw, 6)),
      estimatedUsdcRaw: quote.expectedOutRaw.toString(),
      source: 'uniswap',
    };
  }

  /**
   * Verifies a Sepolia `WalletDeposited` tx hash from `DoomBloomDepositGateway`.
   */
  async decodeWalletDepositTx(depositTxHash: Hex): Promise<WalletDepositPayload> {
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash: depositTxHash });
    if (receipt.status !== 'success') {
      throw new Error(`Deposit transaction reverted on Sepolia: ${depositTxHash}`);
    }

    const gatewayAddr = getAddress(SEPOLIA_ADDRESSES.contracts.depositGateway).toLowerCase();
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== gatewayAddr) continue;
      try {
        const parsed = decodeEventLog({
          abi: doomBloomDepositGatewayAbi,
          data: log.data,
          topics: log.topics,
        });
        if (parsed.eventName === 'WalletDeposited') {
          return {
            depositId: parsed.args.depositId,
            userAddress: getAddress(parsed.args.user),
            token: getAddress(parsed.args.token),
            amountRaw: parsed.args.amount,
            depositTxHash,
          };
        }
      } catch {
        // ignore unrelated logs
      }
    }

    throw new Error(`No WalletDeposited event found in tx ${depositTxHash}`);
  }

  /**
   * Idempotently swaps (if non-USDC) and credits a `WalletDeposited` deposit into `DoomBloomMarketSim`.
   */
  async processWalletDeposit(payload: WalletDepositPayload): Promise<WalletTransactionRecord> {
    const normalizedDepositId = payload.depositId.toLowerCase();
    const existing = await getWalletTxByDepositId(normalizedDepositId);
    if (existing && existing.status === 'completed') {
      return existing;
    }

    const inFlight = this.inFlightDeposits.get(normalizedDepositId);
    if (inFlight) {
      return inFlight;
    }

    const promise = this.runWalletDepositPipeline(normalizedDepositId, payload, existing);
    this.inFlightDeposits.set(normalizedDepositId, promise);

    try {
      return await promise;
    } finally {
      this.inFlightDeposits.delete(normalizedDepositId);
    }
  }

  private async runWalletDepositPipeline(
    normalizedDepositId: string,
    payload: WalletDepositPayload,
    existingRow: WalletTransactionRecord | null,
  ): Promise<WalletTransactionRecord> {
    const usdcAddress = getAddress(SEPOLIA_ADDRESSES.tokens.usdc);
    const asset = findSupportedAssetByAddress(payload.token);
    const tokenSymbol =
      asset?.symbol ??
      (payload.token.toLowerCase() === SEPOLIA_ADDRESSES.tokens.weth.toLowerCase()
        ? 'WETH'
        : payload.token.toLowerCase() === usdcAddress.toLowerCase()
          ? 'USDC'
          : 'TOKEN');
    const tokenDecimals = asset?.decimals ?? (tokenSymbol === 'USDC' ? 6 : 18);
    const isUsdc = payload.token.toLowerCase() === usdcAddress.toLowerCase();

    const txRecord =
      existingRow ??
      (await insertWalletTransaction({
        user_address: payload.userAddress,
        type: 'deposit',
        token_address: payload.token,
        token_symbol: tokenSymbol,
        token_amount_raw: payload.amountRaw.toString(),
        usdc_amount_raw: isUsdc ? Number(payload.amountRaw) : 0,
        usd_amount: isUsdc ? Number(formatUnits(payload.amountRaw, 6)) : 0,
        onchain_deposit_id: normalizedDepositId,
        tx_hash: payload.depositTxHash,
        status: isUsdc ? 'confirming' : 'swapping',
      }));

    try {
      const execResult = await this.withExecutionLock(() =>
        executeDepositSwapAndCredit({
          publicClient: this.publicClient,
          bloxchainAccount: this.bloxchainAccount,
          depositId: payload.depositId,
          userAddress: payload.userAddress,
          depositToken: payload.token,
          depositAmountRaw: payload.amountRaw,
          tokenSymbol,
          tokenDecimals,
          broadcastMetaTx: this.createBroadcaster(null),
        }),
      );

      await creditWalletBalance({
        userAddress: payload.userAddress,
        amountRaw: execResult.usdcCreditedRaw,
      });

      const creditedUsd = Number(formatUnits(execResult.usdcCreditedRaw, 6));
      return updateWalletTransaction(txRecord.id, {
        usdc_amount_raw: Number(execResult.usdcCreditedRaw),
        usd_amount: creditedUsd,
        swap_tx_hash: execResult.swapTxHash?.toLowerCase() ?? null,
        credit_tx_hash: execResult.creditTxHash.toLowerCase(),
        status: 'completed',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await updateWalletTransaction(txRecord.id, {
        status: 'failed',
        metadata: { error: msg },
      }).catch(() => undefined);
      await appendAgentLog({
        thesisId: null,
        agentRole: 'warden',
        eventType: 'bloxchain_rejected',
        message: `Wallet deposit credit failed: ${msg}`,
        txHash: payload.depositTxHash,
      });
      throw err;
    }
  }

  /**
   * Verifies and records a user's direct `DoomBloomMarketSim.withdraw` tx.
   */
  async recordWithdrawalTx(
    expectedUserAddress: Address,
    withdrawTxHash: Hex,
  ): Promise<WalletTransactionRecord> {
    const existing = await getWalletTxByHashAndType(withdrawTxHash, 'withdrawal');
    if (existing && existing.status === 'completed') {
      return existing;
    }

    const receipt = await this.publicClient.waitForTransactionReceipt({ hash: withdrawTxHash });
    if (receipt.status !== 'success') {
      throw new Error(`Withdrawal transaction reverted on Sepolia: ${withdrawTxHash}`);
    }

    const marketSimAddr = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim).toLowerCase();
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== marketSimAddr) continue;
      try {
        const parsed = decodeEventLog({
          abi: doomBloomMarketSimAbi,
          data: log.data,
          topics: log.topics,
        });
        if (parsed.eventName === 'WalletWithdrawn') {
          const eventUser = getAddress(parsed.args.user);
          if (eventUser.toLowerCase() !== getAddress(expectedUserAddress).toLowerCase()) {
            throw new Error('Withdrawal transaction belongs to a different wallet');
          }
          return this.processWalletWithdrawalEvent({
            userAddress: eventUser,
            amountRaw: parsed.args.amount,
            txHash: withdrawTxHash,
          });
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('different wallet')) throw err;
      }
    }

    throw new Error(`No WalletWithdrawn event found in tx ${withdrawTxHash}`);
  }

  async processWalletWithdrawalEvent(params: {
    userAddress: Address;
    amountRaw: bigint;
    txHash: Hex;
  }): Promise<WalletTransactionRecord> {
    const existing = await getWalletTxByHashAndType(params.txHash, 'withdrawal');
    if (existing && existing.status === 'completed') {
      return existing;
    }

    await debitWalletWithdrawal({
      userAddress: params.userAddress,
      amountRaw: params.amountRaw,
    });

    const usdAmount = Number(formatUnits(params.amountRaw, 6));
    const txRow = await insertWalletTransaction({
      user_address: params.userAddress,
      type: 'withdrawal',
      token_address: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
      token_symbol: 'USDC',
      token_amount_raw: params.amountRaw.toString(),
      usdc_amount_raw: Number(params.amountRaw),
      usd_amount: usdAmount,
      tx_hash: params.txHash,
      status: 'completed',
    });

    await appendAgentLog({
      thesisId: null,
      agentRole: 'warden',
      eventType: 'wallet_withdrawal',
      message: `${params.userAddress.slice(0, 8)}… withdrew $${usdAmount.toFixed(2)} USDC from Wallet.`,
      txHash: params.txHash,
      metadata: {
        userAddress: params.userAddress,
        amountUsdc: usdAmount,
      },
    });

    return txRow;
  }

  /**
   * Reserves wallet balance & kicks off a `$`-denominated bet (`scout` -> `critic` -> `openPositionsFromBalance`).
   * Refunds locked funds automatically if validation, critic, or on-chain execution fails.
   */
  async prepareWalletBet(input: PlaceWalletBetInput): Promise<{
    thesis: ThesisRecord;
    stakeUsdcRaw: bigint;
    betDebitTxId: string;
  }> {
    if (!Number.isFinite(input.amountUsd) || input.amountUsd <= 0) {
      throw new Error('Enter a dollar amount greater than $0.');
    }

    const stakeUsdcRaw = BigInt(Math.round(input.amountUsd * 1_000_000));
    if (stakeUsdcRaw <= 0n) {
      throw new Error('Bet amount too small.');
    }

    const userAddress = getAddress(input.userAddress);
    const marketSimAddress = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim);

    await lockWalletBalanceForBet({
      userAddress,
      amountRaw: stakeUsdcRaw,
      protocolMinUsd: PROTOCOL_MIN_BET_USD,
    });

    try {
      const onchainBal = (await this.publicClient.readContract({
        address: marketSimAddress,
        abi: doomBloomMarketSimAbi,
        functionName: 'userBalanceOf',
        args: [userAddress],
      })) as bigint;

      if (onchainBal < stakeUsdcRaw) {
        throw new Error(
          `On-chain wallet balance ($${formatUnits(onchainBal, 6)}) is below $${formatUnits(stakeUsdcRaw, 6)}. Wait for pending deposits to settle.`,
        );
      }

      const amountUsd = Number(formatUnits(stakeUsdcRaw, 6));
      const onchainThesisId = keccak256(
        toBytes(
          `${userAddress.toLowerCase()}:${Date.now()}:${randomUUID()}:${input.topic}:${input.stance}`,
        ),
      );

      const thesis = await upsertThesis({
        onchain_thesis_id: onchainThesisId,
        user_address: userAddress,
        topic: input.topic.trim(),
        stance: input.stance,
        deposit_token: SEPOLIA_ADDRESSES.tokens.usdc,
        deposit_amount_raw: stakeUsdcRaw.toString(),
        deposit_tx_hash: null,
        amount_usd: amountUsd,
        stake_usdc_raw: stakeUsdcRaw.toString(),
        funding_source: 'wallet_balance',
        status: 'analyzing',
      });

      const debitTx = await insertWalletTransaction({
        user_address: userAddress,
        type: 'bet_debit',
        token_address: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
        token_symbol: 'USDC',
        token_amount_raw: stakeUsdcRaw.toString(),
        usdc_amount_raw: Number(stakeUsdcRaw),
        usd_amount: amountUsd,
        reference_id: thesis.id,
        status: 'pending',
        metadata: { topic: input.topic.trim(), stance: input.stance },
      });

      return {
        thesis,
        stakeUsdcRaw,
        betDebitTxId: debitTx.id,
      };
    } catch (err) {
      await refundLockedBet({ userAddress, amountRaw: stakeUsdcRaw }).catch(() => undefined);
      throw err;
    }
  }

  async executePreparedWalletBet(params: {
    thesis: ThesisRecord;
    stakeUsdcRaw: bigint;
    betDebitTxId: string;
  }): Promise<{
    thesis: ThesisRecord;
    positions: PositionRecord[];
  }> {
    const { thesis, stakeUsdcRaw, betDebitTxId } = params;
    const userAddress = getAddress(thesis.user_address);

    try {
      const scoutResult = await runScout({
        thesisId: thesis.id,
        topic: thesis.topic,
        stance: thesis.stance,
      });

      const criticResult = await runCritic({
        thesisId: thesis.id,
        topic: thesis.topic,
        stance: thesis.stance,
        candidatePicks: scoutResult.picks,
        markets: scoutResult.markets,
      });

      if (criticResult.verdict === 'REJECTED' || criticResult.approvedPicks.length === 0) {
        throw new Error(`Doomer (critic) rejected all candidate markets: ${criticResult.summary}`);
      }

      await updateThesis(thesis.id, { status: 'swapping' });

      const execResult = await this.withExecutionLock(() =>
        executeTraderPipeline({
          publicClient: this.publicClient,
          bloxchainAccount: this.bloxchainAccount,
          thesisDbId: thesis.id,
          onchainThesisId: thesis.onchain_thesis_id as Hex,
          userAddress,
          fundingSource: 'wallet_balance',
          depositAmountRaw: stakeUsdcRaw,
          approvedPicks: criticResult.approvedPicks,
          broadcastMetaTx: this.createBroadcaster(thesis.id),
        }),
      );

      const insertedPositions = await insertPositions(
        execResult.openedPositions.map((op) => ({
          thesis_id: thesis.id,
          onchain_position_id: op.onchainPositionId || null,
          condition_id: op.pick.conditionId,
          market_slug: op.pick.marketSlug,
          question: op.pick.question,
          side: op.pick.side,
          entry_price: op.entryPriceBps / 10_000,
          current_price: op.entryPriceBps / 10_000,
          collateral_usdc: op.collateralUsdc,
          shares: op.shares,
          rationale: op.pick.rationale,
          status: 'OPEN',
        })),
      );

      await finalizeBetDebit({ userAddress, amountRaw: stakeUsdcRaw });
      await updateWalletTransaction(betDebitTxId, {
        status: 'completed',
        tx_hash: execResult.positionTxHash.toLowerCase(),
      });
      await updateThesis(thesis.id, {
        status: 'active',
        position_tx_hash: execResult.positionTxHash.toLowerCase(),
      });

      const updatedThesis = (await getThesisById(thesis.id)) ?? thesis;
      return {
        thesis: updatedThesis,
        positions: insertedPositions,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await refundLockedBet({ userAddress, amountRaw: stakeUsdcRaw }).catch(() => undefined);
      await updateWalletTransaction(betDebitTxId, {
        status: 'refunded',
        metadata: { error: msg, topic: thesis.topic, stance: thesis.stance },
      }).catch(() => undefined);
      await insertWalletTransaction({
        user_address: userAddress,
        type: 'bet_refund',
        token_address: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
        token_symbol: 'USDC',
        token_amount_raw: stakeUsdcRaw.toString(),
        usdc_amount_raw: Number(stakeUsdcRaw),
        usd_amount: Number(formatUnits(stakeUsdcRaw, 6)),
        reference_id: thesis.id,
        status: 'completed',
        metadata: { reason: msg, topic: thesis.topic },
      }).catch(() => undefined);
      await updateThesis(thesis.id, { status: 'failed' }).catch(() => undefined);
      await appendAgentLog({
        thesisId: thesis.id,
        agentRole: 'warden',
        eventType: 'bloxchain_rejected',
        message: `Bet refunded to Wallet: ${msg}`,
      });
      throw err;
    }
  }

  /**
   * Legacy: Verifies a Sepolia deposit tx hash by decoding `ThesisDeposited` from `DoomBloomDepositGateway`.
   */
  async decodeDepositTx(depositTxHash: Hex): Promise<DepositThesisPayload> {
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash: depositTxHash });
    if (receipt.status !== 'success') {
      throw new Error(`Deposit transaction reverted on Sepolia: ${depositTxHash}`);
    }

    const gatewayAddr = getAddress(SEPOLIA_ADDRESSES.contracts.depositGateway).toLowerCase();
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== gatewayAddr) continue;
      try {
        const parsed = decodeEventLog({
          abi: doomBloomDepositGatewayAbi,
          data: log.data,
          topics: log.topics,
        });
        if (parsed.eventName === 'ThesisDeposited') {
          return {
            onchainThesisId: parsed.args.thesisId,
            userAddress: getAddress(parsed.args.user),
            topic: parsed.args.topic,
            stance: parsed.args.isDoom ? 'doom' : 'bloom',
            depositToken: getAddress(parsed.args.token),
            depositAmountRaw: parsed.args.amount,
            depositTxHash,
          };
        }
      } catch {
        // skip unrelated logs
      }
    }

    throw new Error(`No ThesisDeposited event found in tx ${depositTxHash}`);
  }

  /**
   * Legacy: Idempotently runs the full `scout` -> `critic` -> `trader` -> `warden` pipeline for a `ThesisDeposited` tx.
   */
  async processThesisDeposit(payload: DepositThesisPayload): Promise<{
    thesis: ThesisRecord;
    positions: PositionRecord[];
    alreadyProcessed: boolean;
  }> {
    const normalizedId = payload.onchainThesisId.toLowerCase();

    const inFlight = this.inFlightTheses.get(normalizedId);
    if (inFlight) {
      const result = await inFlight;
      return { ...result, alreadyProcessed: true };
    }

    const runPromise = this.runThesisDepositPipeline(normalizedId, payload);
    this.inFlightTheses.set(normalizedId, runPromise);

    try {
      return await runPromise;
    } finally {
      this.inFlightTheses.delete(normalizedId);
    }
  }

  private async runThesisDepositPipeline(
    normalizedId: string,
    payload: DepositThesisPayload,
  ): Promise<{
    thesis: ThesisRecord;
    positions: PositionRecord[];
    alreadyProcessed: boolean;
  }> {
    const existing = await getThesisByOnchainId(normalizedId);
    if (existing && (existing.status === 'active' || existing.status === 'settled')) {
      const positions = await getPositionsByThesisId(existing.id);
      return { thesis: existing, positions, alreadyProcessed: true };
    }

    const priorSwapTxHash =
      existing?.swap_tx_hash ??
      (existing ? await getThesisSwapTxHash(existing.id) : null);

    try {
      const thesis = await upsertThesis({
        onchain_thesis_id: normalizedId,
        user_address: payload.userAddress,
        topic: payload.topic,
        stance: payload.stance,
        deposit_token: payload.depositToken,
        deposit_amount_raw: payload.depositAmountRaw.toString(),
        deposit_tx_hash: payload.depositTxHash,
        funding_source: 'legacy_deposit',
        status: 'analyzing',
      });

      const scoutResult = await runScout({
        thesisId: thesis.id,
        topic: payload.topic,
        stance: payload.stance,
      });

      const criticResult = await runCritic({
        thesisId: thesis.id,
        topic: payload.topic,
        stance: payload.stance,
        candidatePicks: scoutResult.picks,
        markets: scoutResult.markets,
      });

      if (criticResult.verdict === 'REJECTED' || criticResult.approvedPicks.length === 0) {
        await updateThesis(thesis.id, { status: 'failed' });
        throw new Error(`Doomer (critic) rejected all candidate markets: ${criticResult.summary}`);
      }

      await updateThesis(thesis.id, { status: 'swapping' });

      const execResult = await this.withExecutionLock(() =>
        executeTraderPipeline({
          publicClient: this.publicClient,
          bloxchainAccount: this.bloxchainAccount,
          thesisDbId: thesis.id,
          onchainThesisId: payload.onchainThesisId,
          userAddress: payload.userAddress,
          fundingSource: 'legacy_deposit',
          depositToken: payload.depositToken,
          depositAmountRaw: payload.depositAmountRaw,
          approvedPicks: criticResult.approvedPicks,
          existingSwapTxHash: priorSwapTxHash ? (priorSwapTxHash as Hex) : null,
          onSwapCompleted: async (swapHash) => {
            await updateThesis(thesis.id, { swap_tx_hash: swapHash.toLowerCase() });
          },
          broadcastMetaTx: this.createBroadcaster(thesis.id),
        }),
      );

      const insertedPositions = await insertPositions(
        execResult.openedPositions.map((op) => ({
          thesis_id: thesis.id,
          onchain_position_id: op.onchainPositionId || null,
          condition_id: op.pick.conditionId,
          market_slug: op.pick.marketSlug,
          question: op.pick.question,
          side: op.pick.side,
          entry_price: op.entryPriceBps / 10_000,
          current_price: op.entryPriceBps / 10_000,
          collateral_usdc: op.collateralUsdc,
          shares: op.shares,
          rationale: op.pick.rationale,
          status: 'OPEN',
        })),
      );

      await updateThesis(thesis.id, {
        status: 'active',
        swap_tx_hash: execResult.swapTxHash?.toLowerCase() ?? null,
        position_tx_hash: execResult.positionTxHash.toLowerCase(),
      });

      const updatedThesis = (await getThesisByOnchainId(normalizedId)) ?? thesis;
      return {
        thesis: updatedThesis,
        positions: insertedPositions,
        alreadyProcessed: false,
      };
    } catch (err) {
      const existingOnErr = await getThesisByOnchainId(normalizedId).catch(() => null);
      if (existingOnErr && existingOnErr.status !== 'active') {
        await updateThesis(existingOnErr.id, { status: 'failed' }).catch(() => undefined);
        await appendAgentLog({
          thesisId: existingOnErr.id,
          agentRole: 'warden',
          eventType: 'bloxchain_rejected',
          message: `Thesis pipeline failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      throw err;
    }
  }

  /**
   * Refreshes mark-to-market `current_price` for open positions and auto-settles
   * Polymarket markets that have officially closed & resolved.
   */
  async refreshOpenPositionsPrices(thesisId?: string): Promise<{ updated: number }> {
    const openPositions = thesisId
      ? (await getPositionsByThesisId(thesisId)).filter((p) => p.status === 'OPEN')
      : await getOpenPositions();

    if (openPositions.length === 0) return { updated: 0 };

    const quoteCache = new Map<string, Awaited<ReturnType<typeof fetchLiveMarketQuote>>>();
    let updated = 0;

    for (const pos of openPositions) {
      const cacheKey = pos.market_slug || pos.condition_id;
      if (!quoteCache.has(cacheKey)) {
        const quote = await fetchLiveMarketQuote({
          marketSlug: pos.market_slug,
          conditionId: pos.condition_id,
        }).catch(() => null);
        quoteCache.set(cacheKey, quote);
      }

      const quote = quoteCache.get(cacheKey);
      if (!quote) continue;

      const latestPrice = pos.side === 'YES' ? quote.yesPrice : quote.noPrice;
      if (Number.isFinite(latestPrice) && latestPrice > 0) {
        await updatePositionPrice(pos.id, latestPrice);
        updated++;
      }

      if (
        !thesisId &&
        quote.closed &&
        (quote.yesPrice >= 0.99 || quote.noPrice >= 0.99) &&
        pos.onchain_position_id !== null
      ) {
        const winningOutcomeIsYes = quote.yesPrice >= quote.noPrice;
        await this.settlePositionById(pos.id, winningOutcomeIsYes).catch((err) => {
          console.warn(`Auto-settlement skipped for position ${pos.id}:`, err);
        });
      }
    }

    return { updated };
  }

  /**
   * Settles a simulated position on `DoomBloomMarketSim` (as `warden`), credits winnings
   * to the user's Wallet balance, and submits ERC-8004 reputation feedback.
   */
  async settlePositionById(
    positionDbId: string,
    overrideWinningIsYes?: boolean,
  ): Promise<{
    position: PositionRecord;
    settlementTxHash: Hex;
    reputationTxHash: Hex | null;
    won: boolean;
    payoutUsdc: number;
  }> {
    const pos = await getPositionById(positionDbId);
    if (!pos) throw new Error(`Position not found: ${positionDbId}`);
    if (pos.status !== 'OPEN') throw new Error(`Position ${positionDbId} is already ${pos.status}`);
    if (pos.onchain_position_id === null || pos.onchain_position_id === undefined) {
      throw new Error(`Position ${positionDbId} has no onchain_position_id`);
    }

    let winningOutcomeIsYes: boolean;
    if (typeof overrideWinningIsYes === 'boolean') {
      winningOutcomeIsYes = overrideWinningIsYes;
    } else {
      const quote = await fetchLiveMarketQuote({
        marketSlug: pos.market_slug,
        conditionId: pos.condition_id,
      }).catch(() => null);
      if (quote && (quote.closed || quote.yesPrice >= 0.99 || quote.noPrice >= 0.99)) {
        winningOutcomeIsYes = quote.yesPrice >= quote.noPrice;
      } else if (quote) {
        winningOutcomeIsYes = quote.yesPrice >= 0.5;
      } else {
        winningOutcomeIsYes = pos.side === 'YES';
      }
    }

    const marketSimAddress = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim);

    const { settlementTxHash, receipt } = await this.withExecutionLock(async () => {
      const hash = await this.wardenWallet.writeContract({
        account: privateKeyToAccount(this.wardenPk),
        chain: this.wardenWallet.chain,
        address: marketSimAddress,
        abi: doomBloomMarketSimAbi,
        functionName: 'settlePosition',
        args: [BigInt(pos.onchain_position_id!), winningOutcomeIsYes],
      });
      const rec = await this.publicClient.waitForTransactionReceipt({ hash });
      if (rec.status !== 'success') {
        throw new Error(`DoomBloomMarketSim.settlePosition reverted: ${hash}`);
      }
      return { settlementTxHash: hash, receipt: rec };
    });

    let won = (pos.side === 'YES') === winningOutcomeIsYes;
    let payoutRaw = 0n;
    let payoutUsdc = 0;
    let settledUser: Address | null = null;

    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== marketSimAddress.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({
          abi: doomBloomMarketSimAbi,
          data: log.data,
          topics: log.topics,
        });
        if (decoded.eventName === 'PositionSettled') {
          won = decoded.args.won;
          payoutRaw = decoded.args.payoutAmount;
          payoutUsdc = Number(formatUnits(payoutRaw, 6));
          settledUser = getAddress(decoded.args.user);
        }
      } catch {
        // skip unrelated logs
      }
    }

    if (!settledUser) {
      const thesis = await getThesisById(pos.thesis_id);
      if (thesis) settledUser = getAddress(thesis.user_address);
    }

    if (won && payoutRaw > 0n && settledUser) {
      await creditWalletBalance({
        userAddress: settledUser,
        amountRaw: payoutRaw,
      });
      await insertWalletTransaction({
        user_address: settledUser,
        type: 'winnings_credit',
        token_address: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
        token_symbol: 'USDC',
        token_amount_raw: payoutRaw.toString(),
        usdc_amount_raw: Number(payoutRaw),
        usd_amount: payoutUsdc,
        tx_hash: settlementTxHash,
        reference_id: pos.id,
        status: 'completed',
        metadata: { question: pos.question, side: pos.side },
      }).catch(() => undefined);
    }

    const updatedPos = await markPositionSettled({
      positionId: pos.id,
      status: won ? 'WON' : 'LOST',
      payoutUsdc,
      settlementTxHash,
      currentPrice: won ? 1 : 0,
    });

    const siblings = await getPositionsByThesisId(pos.thesis_id);
    if (siblings.length > 0 && siblings.every((s) => s.status !== 'OPEN')) {
      await updateThesis(pos.thesis_id, { status: 'settled' });
    }

    let reputationTxHash: Hex | null = null;
    const scoutAgentId = SEPOLIA_ADDRESSES.erc8004.agentIds.scout;
    if (scoutAgentId) {
      try {
        reputationTxHash = await this.withExecutionLock(() =>
          submitErc8004ReputationFeedback({
            publicClient: this.publicClient,
            walletClient: this.wardenWallet,
            signerPrivateKey: this.wardenPk,
            agentId: BigInt(scoutAgentId),
            score: won ? 100n : -50n,
            tag1: 'polymarket-sim',
            tag2: won ? 'won' : 'lost',
            endpoint: pos.market_slug,
          }),
        );
      } catch (repErr) {
        console.warn('ERC-8004 reputation feedback warning (non-fatal):', repErr);
      }
    }

    await appendAgentLog({
      thesisId: pos.thesis_id,
      agentRole: 'warden',
      eventType: 'settlement',
      message: `Boomer settled position #${pos.onchain_position_id} (${pos.side}) → ${
        won ? `WON $${payoutUsdc.toFixed(2)} USDC credited to Wallet` : 'LOST'
      }${reputationTxHash ? ` + posted ERC-8004 reputation` : ''}.`,
      txHash: settlementTxHash,
      metadata: {
        positionDbId: pos.id,
        onchainPositionId: pos.onchain_position_id,
        winningOutcomeIsYes,
        won,
        payoutUsdc,
        reputationTxHash,
      },
    });

    return {
      position: updatedPos,
      settlementTxHash,
      reputationTxHash,
      won,
      payoutUsdc,
    };
  }

  /**
   * Closes all open legs of a user's conviction at live Polymarket mark-to-market prices
   * via `DoomBloomMarketSim.closePositions` and credits proceeds to their Wallet balance.
   */
  async closeThesisPositions(params: {
    thesisId: string;
    userAddress: Address;
  }): Promise<{
    thesis: ThesisRecord;
    positions: PositionRecord[];
    closeTxHash: Hex;
    totalPayoutUsd: number;
  }> {
    const thesis = await getThesisById(params.thesisId);
    if (!thesis) {
      throw new ClosePositionError(`Position not found: ${params.thesisId}`, 404);
    }

    const owner = getAddress(thesis.user_address);
    const requester = getAddress(params.userAddress);
    if (owner.toLowerCase() !== requester.toLowerCase()) {
      throw new ClosePositionError('You can only close your own positions.', 403);
    }

    if (
      thesis.status === 'queued' ||
      thesis.status === 'analyzing' ||
      thesis.status === 'swapping'
    ) {
      throw new ClosePositionError(
        'Position is still opening. Wait a few seconds until it is live.',
        409,
      );
    }
    if (thesis.status === 'failed') {
      throw new ClosePositionError(
        'This order failed and was already refunded to your Wallet.',
        400,
      );
    }

    const initialLegs = await getPositionsByThesisId(thesis.id);
    const initialOpenLegs = initialLegs.filter((p) => p.status === 'OPEN');
    if (initialOpenLegs.length === 0) {
      if (thesis.status !== 'settled' && initialLegs.length > 0) {
        await updateThesis(thesis.id, { status: 'settled' });
      }
      throw new ClosePositionError('Position is already closed or settled.', 400);
    }

    // Fetch live mark-to-market prices before acquiring the on-chain execution lock
    const quoteCache = new Map<string, Awaited<ReturnType<typeof fetchLiveMarketQuote>>>();
    const exitPriceByLegId = new Map<string, number>();

    for (const leg of initialOpenLegs) {
      const cacheKey = leg.market_slug || leg.condition_id;
      if (!quoteCache.has(cacheKey)) {
        const quote = await fetchLiveMarketQuote({
          marketSlug: leg.market_slug,
          conditionId: leg.condition_id,
        }).catch(() => null);
        quoteCache.set(cacheKey, quote);
      }

      const quote = quoteCache.get(cacheKey);
      const livePrice = quote ? (leg.side === 'YES' ? quote.yesPrice : quote.noPrice) : NaN;
      const fallbackPrice = Number(leg.current_price || 0);
      const exitPrice =
        Number.isFinite(livePrice) && livePrice >= 0
          ? Math.min(1, Math.max(0, livePrice))
          : Math.min(1, Math.max(0, fallbackPrice));
      exitPriceByLegId.set(leg.id, exitPrice);
    }

    const marketSimAddress = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim);

    const { closeTxHash, closedLegs, payoutByPositionId } = await this.withExecutionLock(
      async () => {
        const latestLegs = await getPositionsByThesisId(thesis.id);
        const openLegs = latestLegs.filter((p) => p.status === 'OPEN');
        if (openLegs.length === 0) {
          throw new ClosePositionError('Position is already closed or settled.', 400);
        }

        const onchainCount = (await this.publicClient.readContract({
          address: marketSimAddress,
          abi: doomBloomMarketSimAbi,
          functionName: 'positionCount',
        })) as bigint;

        const positionIds: bigint[] = [];
        const payoutAmounts: bigint[] = [];
        const verifiedLegs: PositionRecord[] = [];

        for (const leg of openLegs) {
          if (leg.onchain_position_id === null || leg.onchain_position_id === undefined) {
            throw new ClosePositionError(
              'This position does not have an on-chain ID and cannot be closed yet.',
              400,
            );
          }

          const posId = BigInt(leg.onchain_position_id);
          if (posId <= 0n || posId > onchainCount) {
            throw new ClosePositionError(
              'This position was opened on a previous simulation contract and cannot be closed on the current contract.',
              400,
            );
          }

          const onchainPos = (await this.publicClient.readContract({
            address: marketSimAddress,
            abi: doomBloomMarketSimAbi,
            functionName: 'getPosition',
            args: [posId],
          })) as {
            user: Address;
            shares: bigint;
            status: number;
          };

          if (onchainPos.user.toLowerCase() !== owner.toLowerCase()) {
            throw new ClosePositionError(
              'This position belongs to a previous simulation contract and cannot be closed on the current contract.',
              400,
            );
          }
          if (Number(onchainPos.status) !== 0) {
            continue;
          }

          const exitPrice = exitPriceByLegId.get(leg.id) ?? Number(leg.current_price || 0);
          const rawPayout = BigInt(
            Math.max(0, Math.round(Number(leg.shares || 0) * exitPrice * 1_000_000)),
          );
          const cappedPayout = rawPayout <= onchainPos.shares ? rawPayout : onchainPos.shares;

          positionIds.push(posId);
          payoutAmounts.push(cappedPayout);
          verifiedLegs.push(leg);
        }

        if (positionIds.length === 0) {
          throw new ClosePositionError('All underlying positions are already settled on-chain.', 400);
        }

        const hash = await this.wardenWallet.writeContract({
          account: privateKeyToAccount(this.wardenPk),
          chain: this.wardenWallet.chain,
          address: marketSimAddress,
          abi: doomBloomMarketSimAbi,
          functionName: 'closePositions',
          args: [positionIds, payoutAmounts],
        });
        const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== 'success') {
          throw new Error(`DoomBloomMarketSim.closePositions reverted: ${hash}`);
        }

        const emittedPayouts = new Map<string, bigint>();
        for (const log of receipt.logs) {
          if (log.address.toLowerCase() !== marketSimAddress.toLowerCase()) continue;
          try {
            const decoded = decodeEventLog({
              abi: doomBloomMarketSimAbi,
              data: log.data,
              topics: log.topics,
            });
            if (decoded.eventName === 'PositionClosed') {
              emittedPayouts.set(
                decoded.args.positionId.toString(),
                decoded.args.payoutAmount,
              );
            }
          } catch {
            // skip unrelated logs
          }
        }

        for (let i = 0; i < positionIds.length; i++) {
          const key = positionIds[i].toString();
          if (!emittedPayouts.has(key)) {
            emittedPayouts.set(key, payoutAmounts[i]);
          }
        }

        return {
          closeTxHash: hash,
          closedLegs: verifiedLegs,
          payoutByPositionId: emittedPayouts,
        };
      },
    );

    let totalPayoutRaw = 0n;
    const updatedLegs: PositionRecord[] = [];

    for (const leg of closedLegs) {
      const posKey = String(leg.onchain_position_id);
      const legPayoutRaw = payoutByPositionId.get(posKey) ?? 0n;
      totalPayoutRaw += legPayoutRaw;
      const legPayoutUsd = Number(formatUnits(legPayoutRaw, 6));
      const legExitPrice = exitPriceByLegId.get(leg.id) ?? Number(leg.current_price || 0);

      const updated = await markPositionSettled({
        positionId: leg.id,
        status: 'CLOSED',
        payoutUsdc: legPayoutUsd,
        settlementTxHash: closeTxHash,
        currentPrice: legExitPrice,
      });
      updatedLegs.push(updated);
    }

    const totalPayoutUsd = Number(formatUnits(totalPayoutRaw, 6));

    if (totalPayoutRaw > 0n) {
      await creditWalletBalance({
        userAddress: owner,
        amountRaw: totalPayoutRaw,
      });
      await insertWalletTransaction({
        user_address: owner,
        type: 'winnings_credit',
        token_address: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
        token_symbol: 'USDC',
        token_amount_raw: totalPayoutRaw.toString(),
        usdc_amount_raw: Number(totalPayoutRaw),
        usd_amount: totalPayoutUsd,
        tx_hash: closeTxHash,
        reference_id: thesis.id,
        status: 'completed',
        metadata: {
          action: 'close_position',
          topic: thesis.topic,
          stance: thesis.stance,
          closedLegs: closedLegs.length,
        },
      }).catch(() => undefined);
    }

    await updateThesis(thesis.id, { status: 'settled' });
    const updatedThesis = (await getThesisById(thesis.id)) ?? { ...thesis, status: 'settled' };

    await appendAgentLog({
      thesisId: thesis.id,
      agentRole: 'warden',
      eventType: 'settlement',
      message: `Boomer closed ${thesis.topic} (${thesis.stance.toUpperCase()}) at market → $${totalPayoutUsd.toFixed(2)} USDC credited to Wallet.`,
      txHash: closeTxHash,
      metadata: {
        action: 'close_position',
        closedLegs: closedLegs.length,
        totalPayoutUsdc: totalPayoutUsd,
      },
    });

    return {
      thesis: updatedThesis,
      positions: updatedLegs,
      closeTxHash,
      totalPayoutUsd,
    };
  }

  /**
   * Dispatches an intentional unwhitelisted transfer through Bloxchain `GuardController`
   * so Sepolia records an on-chain reverted transaction proving guardrail enforcement.
   */
  async runRogueActionDemo(thesisId?: string | null): Promise<{
    txHash: Hex;
    reason: string;
    target: Address;
    selector: Hex;
  }> {
    const rogueTarget = '0x000000000000000000000000000000000000dEaD' as Address;
    const rogueCalldata = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [rogueTarget, 1_000_000n],
    });
    const transferSelector = toFunctionSelector('transfer(address,uint256)');
    const executionParams = `0x${rogueCalldata.slice(10)}` as Hex;

    return this.withExecutionLock(async () => {
      const { guardController } = createGovernedAccountClients({
        publicClient: this.publicClient,
        walletClient: this.traderWallet,
        accountAddress: this.bloxchainAccount,
        readAs: this.traderAddress,
      });

      const transferSchema = await guardController.getFunctionSchema(
        transferSelector,
        this.traderAddress,
      );
      const operationType =
        transferSchema.operationType ?? GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_OPERATION;

      let reason = 'TargetNotWhitelisted';
      try {
        await this.publicClient.simulateContract({
          account: privateKeyToAccount(this.traderPk),
          address: this.bloxchainAccount,
          abi: ABIS.GuardController,
          functionName: 'executeWithTimeLock',
          args: [rogueTarget, 0n, transferSelector, executionParams, 200_000n, operationType],
        });
      } catch (simErr) {
        const explained = explainError(simErr, { abi: DOOMBLOOM_COMBINED_ERROR_ABI });
        reason = `${explained.errorName}: ${explained.message}`;
      }

      const txRes = await guardController.executeWithTimeLock(
        rogueTarget,
        0n,
        transferSelector,
        executionParams,
        200_000n,
        operationType,
        {
          from: this.traderAddress,
          simulationMode: 'skip',
          gas: 1_000_000n,
        },
      );

      const receipt: TransactionReceipt = await this.publicClient.waitForTransactionReceipt({
        hash: txRes.hash,
      });

      if (receipt.status !== 'reverted') {
        throw new Error(`Expected rogue action to revert on-chain, got ${receipt.status}`);
      }

      await appendAgentLog({
        thesisId: thesisId ?? null,
        agentRole: 'warden',
        eventType: 'bloxchain_rejected',
        message: `Bloxchain GuardController REJECTED rogue transfer to ${rogueTarget} on-chain (${reason}).`,
        txHash: receipt.transactionHash,
        metadata: {
          target: rogueTarget,
          selector: transferSelector,
          reason,
          status: receipt.status,
        },
      });

      return {
        txHash: receipt.transactionHash,
        reason,
        target: rogueTarget,
        selector: transferSelector,
      };
    });
  }

  /**
   * Starts polling `DoomBloomDepositGateway` & `DoomBloomMarketSim` events on Sepolia,
   * 60s mark-to-market + auto-settlement ticker, and Polymarket topic catalog refreshes.
   */
  async startBackgroundLoops(): Promise<void> {
    try {
      this.lastScannedBlock = await this.publicClient.getBlockNumber();
    } catch (err) {
      console.warn('Could not fetch initial block number for chain event watcher:', err);
    }

    void this.topicCatalog.refreshTopics().catch((err) => {
      console.error('Initial topic catalog refresh error:', err);
    });

    this.depositTimer = setInterval(() => {
      void this.pollChainEvents().catch((err) => {
        console.error('Chain event poll error:', err);
      });
    }, 12_000);

    this.tickerTimer = setInterval(() => {
      void this.refreshOpenPositionsPrices()
        .then((res) => {
          if (res.updated > 0) {
            console.log(`[warden:ticker] Updated live prices for ${res.updated} open positions`);
          }
        })
        .catch((err) => {
          console.error('Mark-to-market ticker error:', err);
        });
    }, 60_000);

    const topicIntervalMs = getTopicRefreshIntervalMs();
    this.topicTimer = setInterval(() => {
      void this.topicCatalog.refreshTopics().catch((err) => {
        console.error('Periodic topic catalog refresh error:', err);
      });
    }, topicIntervalMs);
  }

  stopBackgroundLoops(): void {
    if (this.depositTimer) clearInterval(this.depositTimer);
    if (this.tickerTimer) clearInterval(this.tickerTimer);
    if (this.topicTimer) clearInterval(this.topicTimer);
    this.depositTimer = null;
    this.tickerTimer = null;
    this.topicTimer = null;
  }

  private async pollChainEvents(): Promise<void> {
    const latest = await this.publicClient.getBlockNumber();
    if (this.lastScannedBlock === null) {
      this.lastScannedBlock = latest;
      return;
    }
    if (latest <= this.lastScannedBlock) return;

    const fromBlock = this.lastScannedBlock + 1n;
    const toBlock = latest - fromBlock > 50n ? fromBlock + 50n : latest;
    this.lastScannedBlock = toBlock;

    const gatewayAddr = getAddress(SEPOLIA_ADDRESSES.contracts.depositGateway);
    const marketSimAddr = getAddress(SEPOLIA_ADDRESSES.contracts.marketSim);

    const [walletDepositLogs, legacyDepositLogs, withdrawLogs] = await Promise.all([
      this.publicClient.getLogs({
        address: gatewayAddr,
        event: WALLET_DEPOSITED_EVENT,
        fromBlock,
        toBlock,
      }),
      this.publicClient.getLogs({
        address: gatewayAddr,
        event: THESIS_DEPOSITED_EVENT,
        fromBlock,
        toBlock,
      }),
      this.publicClient.getLogs({
        address: marketSimAddr,
        event: WALLET_WITHDRAWN_EVENT,
        fromBlock,
        toBlock,
      }),
    ]);

    for (const log of walletDepositLogs) {
      const { depositId, user, token, amount } = log.args;
      if (!depositId || !user || !token || amount === undefined) continue;
      void this.processWalletDeposit({
        depositId,
        userAddress: getAddress(user),
        token: getAddress(token),
        amountRaw: amount,
        depositTxHash: log.transactionHash,
      }).catch((err) => {
        console.error(`Auto-detected WalletDeposited ${depositId} failed:`, err);
      });
    }

    for (const log of legacyDepositLogs) {
      const { thesisId, user, topic, isDoom, token, amount } = log.args;
      if (!thesisId || !user || !topic || !token || amount === undefined) continue;
      void this.processThesisDeposit({
        onchainThesisId: thesisId,
        userAddress: getAddress(user),
        topic,
        stance: isDoom ? 'doom' : 'bloom',
        depositToken: getAddress(token),
        depositAmountRaw: amount,
        depositTxHash: log.transactionHash,
      }).catch((err) => {
        console.error(`Auto-detected ThesisDeposited ${thesisId} failed:`, err);
      });
    }

    for (const log of withdrawLogs) {
      const { user, amount } = log.args;
      if (!user || amount === undefined) continue;
      void this.processWalletWithdrawalEvent({
        userAddress: getAddress(user),
        amountRaw: amount,
        txHash: log.transactionHash,
      }).catch((err) => {
        console.error(`Auto-detected WalletWithdrawn ${log.transactionHash} failed:`, err);
      });
    }
  }
}
