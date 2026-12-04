import { ABIS, GUARD_CONTROLLER_OPERATION_TYPES, explainError } from '@bloxchain/sdk';
import {
  SEPOLIA_ADDRESSES,
  doomBloomDepositGatewayAbi,
  doomBloomMarketSimAbi,
  type PositionRecord,
  type ThesisRecord,
  type ThesisStance,
} from '@doomorbloom/shared';
import {
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  getAddress,
  parseAbiItem,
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
import { TopicCatalogService, getTopicRefreshIntervalMs } from '../lib/topics.js';
import {
  appendAgentLog,
  getOpenPositions,
  getPositionById,
  getPositionsByThesisId,
  getThesisByOnchainId,
  getThesisSwapTxHash,
  insertPositions,
  markPositionSettled,
  updatePositionPrice,
  updateThesis,
  upsertThesis,
} from '../lib/supabase.js';
import { runCritic } from './critic.js';
import { runScout } from './scout.js';
import { executeTraderPipeline, type MetaTxBroadcaster } from './trader.js';

const THESIS_DEPOSITED_EVENT = parseAbiItem(
  'event ThesisDeposited(bytes32 indexed thesisId, address indexed user, string topic, bool isDoom, address indexed token, uint256 amount)',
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

/**
 * Boomer (`warden`):
 * - Broadcasts `trader`'s signed meta-txs via Bloxchain `BROADCASTER_ROLE`
 * - Watches `ThesisDeposited` events on Sepolia (plus `POST /api/theses` trigger)
 * - Runs 60s mark-to-market ticker against Polymarket Gamma API
 * - Settles simulated positions + submits ERC-8004 Reputation feedback
 * - Executes deterministic Rogue Action to demonstrate `GuardController` rejection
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

  /**
   * Verifies a Sepolia deposit tx hash by decoding `ThesisDeposited` from `DoomBloomDepositGateway`.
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
   * Idempotently runs the full `scout` -> `critic` -> `trader` -> `warden` pipeline for a thesis deposit.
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
        status: 'analyzing',
      });

      const catalogMarkets = await this.topicCatalog.ensureMarketsLoaded().catch(() => []);

      const scoutResult = await runScout({
        thesisId: thesis.id,
        topic: payload.topic,
        stance: payload.stance,
        catalogMarkets,
      });

      const criticResult = await runCritic({
        thesisId: thesis.id,
        topic: payload.topic,
        stance: payload.stance,
        causalThesis: scoutResult.causalNarrative,
        candidatePicks: scoutResult.picks,
        markets: scoutResult.markets,
      });

      if (criticResult.verdict === 'REJECTED' || criticResult.approvedPicks.length === 0) {
        await updateThesis(thesis.id, { status: 'failed' });
        throw new Error(`Doomer (critic) rejected all candidate markets: ${criticResult.summary}`);
      }

      await updateThesis(thesis.id, { status: 'swapping' });

      const execResult = await this.withExecutionLock(async () => {
        const { guardController } = createGovernedAccountClients({
          publicClient: this.publicClient,
          walletClient: this.wardenWallet,
          accountAddress: this.bloxchainAccount,
          readAs: this.traderAddress,
        });

        const broadcastMetaTx: MetaTxBroadcaster = async ({
          eventType,
          message,
          signedMetaTx,
          metadata,
        }) => {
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
            thesisId: thesis.id,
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

        return executeTraderPipeline({
          publicClient: this.publicClient,
          bloxchainAccount: this.bloxchainAccount,
          thesisDbId: thesis.id,
          onchainThesisId: payload.onchainThesisId,
          userAddress: payload.userAddress,
          depositToken: payload.depositToken,
          depositAmountRaw: payload.depositAmountRaw,
          approvedPicks: criticResult.approvedPicks,
          existingSwapTxHash: priorSwapTxHash ? (priorSwapTxHash as Hex) : null,
          onSwapCompleted: async (swapHash) => {
            await updateThesis(thesis.id, { swap_tx_hash: swapHash.toLowerCase() });
          },
          broadcastMetaTx,
        });
      });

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
   * Refreshes mark-to-market `current_price` for open positions (all or scoped to one thesis).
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
    }

    return { updated };
  }

  /**
   * Settles a simulated position on `DoomBloomMarketSim` (as `warden`), updates Supabase,
   * and submits post-settlement reputation feedback to ERC-8004 Reputation Registry.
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
    let payoutUsdc = 0;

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
          payoutUsdc = Number(formatUnits(decoded.args.payoutAmount, 6));
        }
      } catch {
        // skip unrelated logs
      }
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

    // Submit ERC-8004 Reputation Registry feedback for Bloomer (`scout`)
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
        won ? `WON $${payoutUsdc.toFixed(2)} USDC` : 'LOST'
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
   * Starts polling `DoomBloomDepositGateway` for `ThesisDeposited` events, 60s mark-to-market updates,
   * and periodic Polymarket topic discovery & analysis refreshes.
   */
  async startBackgroundLoops(): Promise<void> {
    try {
      this.lastScannedBlock = await this.publicClient.getBlockNumber();
    } catch (err) {
      console.warn('Could not fetch initial block number for deposit watcher:', err);
    }

    // Warm topic catalog from Polymarket immediately in the background
    void this.topicCatalog.refreshTopics().catch((err) => {
      console.error('Initial topic catalog refresh error:', err);
    });

    this.depositTimer = setInterval(() => {
      void this.pollDepositEvents().catch((err) => {
        console.error('Deposit event poll error:', err);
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

  private async pollDepositEvents(): Promise<void> {
    const latest = await this.publicClient.getBlockNumber();
    if (this.lastScannedBlock === null) {
      this.lastScannedBlock = latest;
      return;
    }
    if (latest <= this.lastScannedBlock) return;

    const fromBlock = this.lastScannedBlock + 1n;
    const toBlock = latest - fromBlock > 50n ? fromBlock + 50n : latest;
    this.lastScannedBlock = toBlock;

    const logs = await this.publicClient.getLogs({
      address: getAddress(SEPOLIA_ADDRESSES.contracts.depositGateway),
      event: THESIS_DEPOSITED_EVENT,
      fromBlock,
      toBlock,
    });

    for (const log of logs) {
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
        console.error(`Auto-detected deposit ${thesisId} processing failed:`, err);
      });
    }
  }
}
