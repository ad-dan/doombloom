import {
  MarketSourceType,
  MarketStatus,
  PREDICT_MARKET_ACCOUNT_SIZE,
  PositionRecord,
  PositionSide,
  ResolverPolicyMode,
  ResolverReputationRecord,
  ResolverTrustSummary,
  SOLANA_ADDRESSES,
  SOLANA_CLUSTER,
  SOLANA_DEFAULT_DEVNET_RPC,
  SolMarketRecord,
  ThesisEntryMode,
  ThesisLegBlueprint,
  ThesisRecord,
  ThesisStance,
  TradeAction,
  TradeLegQuoteSummary,
  WalletAccountSummary,
  getPmAmmProgramId,
  getTestUsdcMint,
} from '@doomorbloom/shared';
import {
  AddressLookupTableAccount,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { fetchJupiterPredictMarketQuote, isJupiterPredictConfigured } from '../lib/jupiter-predict.js';
import { HttpError } from '../lib/auth.js';
import { fetchKalshiMarketQuote } from '../lib/kalshi.js';
import {
  DevnetPmAmmMarket,
  PM_AMM_HEAVY_COMPUTE_UNITS,
  buildMissingFeeAtaInstructions,
  compileInstructionsToV0Tx,
  createReadOnlyPmAmmClient,
  createWardenPmAmmClient,
  deterministicSlugHex,
  ensureSharedAddressLookupTable,
  fetchMarkets,
  filterActiveDevnetMarkets,
  getSolanaConnection,
  getWalletBalances,
  loadWardenKeypair,
  marketIdToHex,
  marketState,
  sendSignedV0TxWithLogs,
  toDevnetPmAmmMarket,
} from '../lib/pm-amm.js';
import { fetchLiveMarketQuote } from '../lib/polymarket.js';
import {
  evaluatePythThresholdOutcome,
  fetchSpotPrice,
  getPriceOracleMode,
  isPythHermesKeyConfigured,
} from '../lib/price-oracle.js';
import {
  appendAgentLog,
  creditSolWalletBalance,
  ensureSolWalletAccount,
  formatWalletAccountSummary,
  getMarketByHexId,
  getOpenPositions,
  getPositionById,
  getPositionsByThesisId,
  getResolverReputations,
  getSupabaseClient,
  getThesisById,
  insertPositions,
  insertSolWalletTransaction,
  recordStanFeeDistribution,
  tagSolMarketTopic,
  updatePositionPrice,
  updateSolMarketStatus,
  updateThesis,
  upsertResolverReputations,
  upsertSolMarket,
  upsertThesis,
} from '../lib/supabase.js';
import { rotateStaleStanPositions } from './stan.js';
import {
  computeResolverReputations,
  evaluateAuthorityTrust,
  getMinResolverTrustScore,
  getResolverPolicyMode,
  type RawMarketEntry,
} from '../lib/resolver-reputation.js';
import { TopicCatalogService, getTopicRefreshIntervalMs } from '../lib/topics.js';
import { TopicMarketIndex } from '../lib/topic-index.js';
import { getDailyThesisPrompts } from '../lib/thesis-prompts.js';
import {
  getThesisSeedIntervalMs,
  isThesisSeedingEnabled,
  seedDailyMarketTheses,
  type SeedDailyThesesResult,
} from '../lib/thesis-seeder.js';

const MARKET_CACHE_TTL_MS = 120_000;
const REPUTATION_SYNC_TTL_MS = 300_000;
const POSITION_SYNC_INTERVAL_MS = 60_000;
const DEFAULT_SEED_USDC = 10;

function truncateMarketName64(question: string): string {
  const clean = question.replace(/\s+/g, ' ').trim();
  const buf = Buffer.from(clean, 'utf8');
  if (buf.byteLength <= 64) return clean;
  return buf.subarray(0, 61).toString('utf8').replace(/\uFFFD/g, '') + '...';
}

export interface EnsuredPoolLeg {
  blueprint: ThesisLegBlueprint;
  marketRecord: SolMarketRecord;
  marketAccount: NonNullable<Awaited<ReturnType<typeof fetchMarkets>>[number]>;
  needsLiquiditySeed: boolean;
}

/**
 * Boomer (`warden`):
 * Predict Devnet pm-AMM pool seeder, Devnet market index cache, ALT maintainer,
 * tx verifier/indexer, and market settlement keeper.
 */
export class WardenService {
  readonly rpcUrl: string;
  readonly connection;
  readonly readClient;
  readonly wardenKeypair: Keypair | null;
  readonly wardenClient;
  readonly topicCatalog = new TopicCatalogService();
  /** Shared Doblo + Stan topic → markets / prebuilt-thesis index. */
  readonly topicIndex: TopicMarketIndex = new TopicMarketIndex(this);

  private topicTimer: NodeJS.Timeout | null = null;
  private positionSyncTimer: NodeJS.Timeout | null = null;
  private thesisSeedTimer: NodeJS.Timeout | null = null;
  private thesisSeedInFlight: Promise<SeedDailyThesesResult> | null = null;
  private cachedMarkets: DevnetPmAmmMarket[] = [];
  private cachedMarketsAt = 0;
  private marketsInFlight: Promise<DevnetPmAmmMarket[]> | null = null;
  private reputationByAuthority = new Map<string, ResolverReputationRecord>();
  private reputationSyncedAt = 0;
  private reputationSyncInFlight: Promise<void> | null = null;
  private autoSettleInFlight: Promise<{
    checked: number;
    settledCount: number;
    settled: Array<{ marketPda: string; question: string; side: 'yes' | 'no'; reason: string; txSig: string | null }>;
  }> | null = null;
  private altPubkey: PublicKey | null = null;

  constructor() {
    this.rpcUrl = process.env.SOLANA_RPC_URL?.trim() || SOLANA_DEFAULT_DEVNET_RPC;
    this.connection = getSolanaConnection();
    this.readClient = createReadOnlyPmAmmClient(this.connection);
    this.wardenKeypair = loadWardenKeypair();
    this.wardenClient = this.wardenKeypair
      ? createWardenPmAmmClient(this.wardenKeypair, this.connection)
      : null;

    const configuredAlt = process.env.WARDEN_ALT_ADDRESS?.trim();
    if (configuredAlt) {
      try {
        this.altPubkey = new PublicKey(configuredAlt);
      } catch {
        this.altPubkey = null;
      }
    }
  }

  getWardenPubkey(): string {
    return this.wardenKeypair?.publicKey.toBase58() || SOLANA_ADDRESSES.actors.warden;
  }

  getWardenKeypair(): Keypair | null {
    return this.wardenKeypair;
  }

  async getWardenBalances(): Promise<{ sol: number; usdc: number; usdcRaw: bigint }> {
    const pubkey = new PublicKey(this.getWardenPubkey());
    return getWalletBalances(this.connection, pubkey, this.readClient.collateralMint);
  }

  async getDevnetHealth(): Promise<{
    cluster: string;
    rpcUrl: string;
    slot: number | null;
    pmAmmProgramId: string;
    usdcMint: string;
    wardenPubkey: string;
    wardenSolBalance: number | null;
    wardenUsdcBalance: number | null;
    activeDevnetMarketsCount: number;
    altAddress: string | null;
  }> {
    let slot: number | null = null;
    let wardenSolBalance: number | null = null;
    let wardenUsdcBalance: number | null = null;

    try {
      const [s, bal] = await Promise.all([
        this.connection.getSlot('confirmed'),
        this.getWardenBalances(),
      ]);
      slot = s;
      wardenSolBalance = Number(bal.sol.toFixed(4));
      wardenUsdcBalance = Number(bal.usdc.toFixed(2));
    } catch {
      // Keep nullable health values on transient RPC error
    }

    return {
      cluster: SOLANA_CLUSTER,
      rpcUrl: this.rpcUrl,
      slot,
      pmAmmProgramId: getPmAmmProgramId(),
      usdcMint: getTestUsdcMint(),
      wardenPubkey: this.getWardenPubkey(),
      wardenSolBalance,
      wardenUsdcBalance,
      activeDevnetMarketsCount: this.cachedMarkets.length,
      altAddress: this.altPubkey?.toBase58() ?? null,
    };
  }

  async getActiveDevnetMarkets(forceRefresh = false): Promise<DevnetPmAmmMarket[]> {
    const fresh = Date.now() - this.cachedMarketsAt < MARKET_CACHE_TTL_MS;
    if (!forceRefresh && fresh && this.cachedMarkets.length > 0) {
      return this.cachedMarkets;
    }
    if (this.marketsInFlight) {
      return this.marketsInFlight;
    }

    this.marketsInFlight = (async () => {
      try {
        const allEntries = await this.readClient.fetchAllMarkets(PREDICT_MARKET_ACCOUNT_SIZE);
        const list = filterActiveDevnetMarkets(this.readClient, allEntries, {
          minLiquidityUsdc: 2,
          minSecondsLeft: 300,
        });
        this.cachedMarkets = list;
        this.cachedMarketsAt = Date.now();

        if (
          forceRefresh ||
          Date.now() - this.reputationSyncedAt >= REPUTATION_SYNC_TTL_MS ||
          this.reputationByAuthority.size === 0
        ) {
          await this.syncResolverReputationFromEntries(allEntries).catch((err) => {
            console.warn('Boomer resolver reputation sync warning:', err);
          });
        }
        return list;
      } finally {
        this.marketsInFlight = null;
      }
    })();

    return this.marketsInFlight;
  }

  /** Last scanned active Devnet markets (no RPC; may be up to MARKET_CACHE_TTL_MS stale). */
  getCachedDevnetMarkets(): DevnetPmAmmMarket[] {
    return this.cachedMarkets;
  }

  getResolverPolicyConfig(): { policyMode: ResolverPolicyMode; minTrustScore: number } {
    return {
      policyMode: getResolverPolicyMode(),
      minTrustScore: getMinResolverTrustScore(),
    };
  }

  private async syncResolverReputationFromEntries(allEntries: RawMarketEntry[]): Promise<void> {
    if (this.reputationSyncInFlight) return this.reputationSyncInFlight;
    this.reputationSyncInFlight = (async () => {
      const records = await computeResolverReputations({
        markets: allEntries,
        wardenAuthority: this.getWardenPubkey(),
      });
      const nextMap = new Map<string, ResolverReputationRecord>();
      for (const r of records) {
        nextMap.set(r.authority_pubkey, r);
      }
      this.reputationByAuthority = nextMap;
      this.reputationSyncedAt = Date.now();
      await upsertResolverReputations(records);
    })().finally(() => {
      this.reputationSyncInFlight = null;
    });
    return this.reputationSyncInFlight;
  }

  async ensureResolverReputationLoaded(forceRefresh = false): Promise<Map<string, ResolverReputationRecord>> {
    if (!forceRefresh && this.reputationByAuthority.size > 0) {
      return this.reputationByAuthority;
    }
    if (!forceRefresh) {
      const dbRows = await getResolverReputations(500).catch(() => [] as ResolverReputationRecord[]);
      if (dbRows.length > 0) {
        const map = new Map<string, ResolverReputationRecord>();
        for (const row of dbRows) map.set(row.authority_pubkey, row);
        this.reputationByAuthority = map;
        return this.reputationByAuthority;
      }
    }
    await this.getActiveDevnetMarkets(true);
    return this.reputationByAuthority;
  }

  evaluateAuthority(authority: string): {
    allowed: boolean;
    reason?: string;
    record: ResolverReputationRecord;
    summary: ResolverTrustSummary;
  } {
    return evaluateAuthorityTrust({
      authority,
      reputation: this.reputationByAuthority.get(authority) ?? null,
      wardenAuthority: this.getWardenPubkey(),
    });
  }

  listResolverReputations(limit = 100): ResolverReputationRecord[] {
    return Array.from(this.reputationByAuthority.values())
      .sort((a, b) => b.trust_score - a.trust_score || b.resolved_markets - a.resolved_markets)
      .slice(0, limit);
  }

  async getLookupTableForMarkets(marketPdas: PublicKey[]): Promise<AddressLookupTableAccount | null> {
    if (!this.wardenKeypair || marketPdas.length === 0) return null;
    try {
      const addresses: PublicKey[] = [];
      const fetched = await fetchMarkets(this.readClient, marketPdas);
      marketPdas.forEach((pda, idx) => {
        const acct = fetched[idx];
        addresses.push(
          pda,
          this.readClient.yesMint(pda),
          this.readClient.noMint(pda),
          this.readClient.marketVault(pda),
        );
        if (acct) {
          addresses.push(acct.authority);
        }
      });
      const alt = await ensureSharedAddressLookupTable({
        connection: this.connection,
        wardenKeypair: this.wardenKeypair,
        existingAltPubkey: this.altPubkey,
        addresses,
      });
      if (alt) {
        this.altPubkey = alt.key;
      }
      return alt;
    } catch (err) {
      console.warn('Boomer ALT maintenance warning (falling back without ALT):', err);
      return null;
    }
  }

  /**
   * Resolves every thesis leg to a live on-chain Predict pm-AMM market (reusing existing Devnet markets
   * or lazily creating new CUSTOM markets via Boomer's keypair), persisting rows in `sol_markets`.
   */
  async ensurePoolsForLegs(params: {
    legs: ThesisLegBlueprint[];
    thesisId?: string | null;
    topic?: string | null;
    seedZeroLiquidity?: boolean;
  }): Promise<EnsuredPoolLeg[]> {
    const results: EnsuredPoolLeg[] = [];
    const activeDevnet = await this.getActiveDevnetMarkets().catch(() => [] as DevnetPmAmmMarket[]);
    await this.ensureResolverReputationLoaded().catch(() => undefined);
    const devnetByPda = new Map(activeDevnet.map((m) => [m.marketPda, m]));

    let wardenBal: { sol: number; usdc: number } | null = null;
    const ensureWardenBal = async () => {
      if (!wardenBal) wardenBal = await this.getWardenBalances();
      return wardenBal;
    };

    for (const leg of params.legs) {
      let candidatePda = leg.marketPda?.trim() || null;

      // Also check if conditionId itself is already a base58 Predict market PDA
      if (!candidatePda && leg.conditionId && !leg.conditionId.startsWith('0x') && !leg.conditionId.startsWith('custom:')) {
        try {
          new PublicKey(leg.conditionId);
          candidatePda = leg.conditionId;
        } catch {
          candidatePda = null;
        }
      }

      // Check existing DB cache by condition_id or market_id_hex
      let dbRow: SolMarketRecord | null = null;
      if (leg.marketIdHex) {
        dbRow = await getMarketByHexId(leg.marketIdHex);
      }
      if (!dbRow && leg.conditionId) {
        const sb = getSupabaseClient();
        const { data } = await sb
          .from('sol_markets')
          .select('*')
          .eq('external_condition_id', leg.conditionId)
          .eq('status', 'OPEN')
          .maybeSingle();
        if (data) dbRow = data as SolMarketRecord;
      }
      if (!candidatePda && dbRow?.market_pda) {
        candidatePda = dbRow.market_pda;
      }

      // Fetch live on-chain MarketAccount if we have a PDA
      if (candidatePda) {
        const pda = new PublicKey(candidatePda);
        let liveAccount =
          devnetByPda.get(candidatePda)?.account ?? (await this.readClient.fetchMarket(pda));
        if (liveAccount) {
          let decoded = toDevnetPmAmmMarket(this.readClient, pda, liveAccount);
          if (!decoded.resolved && decoded.secondsLeft >= 60) {
            const trustCheck = this.evaluateAuthority(decoded.creatorAuthority);
            if (!trustCheck.allowed) {
              throw new Error(
                `Blocked untrusted market "${decoded.question || candidatePda}": ${trustCheck.reason}`,
              );
            }

            // If this pool has < 5 USDC effective liquidity or < 8 mUSDC in its vault
            // (e.g. an unseeded or low-vault dust pool like $3.33 vaults that fail with 6015 InsufficientVault):
            // 1) For a clean unseeded pool (lZero <= 0), have Boomer seed it now when not in seedZeroLiquidity mode.
            // 2) For a low-vault/degenerate pool (lZero > 0 && (lEff < 5 || vaultUsdc < 8)), close the stale DB row and create a healthy pool.
            if (!params.seedZeroLiquidity) {
              const vaultBalanceRes = await this.connection
                .getTokenAccountBalance(new PublicKey(decoded.vaultPda), 'confirmed')
                .catch(() => null);
              const vaultUsdc = Number(vaultBalanceRes?.value?.uiAmountString ?? 0);

              if (decoded.lEff < 5 || vaultUsdc < 8) {
                if (decoded.lZero <= 0 && this.wardenClient) {
                  const bal = await ensureWardenBal();
                  if (bal.usdc >= DEFAULT_SEED_USDC && bal.sol >= 0.02) {
                    try {
                      await this.wardenClient.send.depositLiquidity(pda, DEFAULT_SEED_USDC);
                      bal.usdc -= DEFAULT_SEED_USDC;
                      bal.sol = Math.max(0, bal.sol - 0.005);
                      const refreshed = await this.readClient.fetchMarket(pda);
                      if (refreshed) {
                        liveAccount = refreshed;
                        decoded = toDevnetPmAmmMarket(this.readClient, pda, liveAccount);
                      }
                    } catch (seedErr) {
                      console.warn(
                        `Boomer seed-on-reuse warning for ${decoded.marketPda}:`,
                        seedErr,
                      );
                    }
                  }
                }

                const refreshedVault = await this.connection
                  .getTokenAccountBalance(new PublicKey(decoded.vaultPda), 'confirmed')
                  .catch(() => null);
                const refreshedVaultUsdc = Number(refreshedVault?.value?.uiAmountString ?? vaultUsdc);

                if (decoded.lEff < 5 || refreshedVaultUsdc < 8) {
                  if (dbRow?.id) {
                    const sb = getSupabaseClient();
                    await sb
                      .from('sol_markets')
                      .update({ status: 'EXPIRED', updated_at: new Date().toISOString() })
                      .eq('id', dbRow.id);
                  }
                  liveAccount = null;
                }
              }
            }

            if (liveAccount) {
              const upserted = await upsertSolMarket({
                market_id_hex: decoded.marketIdHex,
                onchain_market_id: decoded.onchainMarketId,
                market_pda: decoded.marketPda,
                vault_pda: decoded.vaultPda,
                yes_mint: decoded.yesMint,
                no_mint: decoded.noMint,
                source_type: (leg.sourceType ?? dbRow?.source_type ?? 'MIRRORED') as MarketSourceType,
                external_condition_id: leg.conditionId || decoded.marketPda,
                question: decoded.question || leg.question,
                yes_price: decoded.yesPrice,
                reserve_yes: decoded.reserveYes,
                reserve_no: decoded.reserveNo,
                liquidity_l0: decoded.lZero,
                expiry_ts: decoded.expiryIso,
                pyth_feed_id: leg.pythFeedId ?? dbRow?.pyth_feed_id ?? null,
                target_price: leg.targetPrice ?? dbRow?.target_price ?? null,
                creator_authority: decoded.creatorAuthority,
                topic: params.topic ?? dbRow?.topic ?? null,
                status: 'OPEN',
                init_tx_sig: dbRow?.init_tx_sig ?? null,
              });
              if (params.topic) {
                await tagSolMarketTopic(decoded.marketPda, params.topic);
              }

              results.push({
                blueprint: {
                  ...leg,
                  sourceType: upserted.source_type,
                  marketIdHex: upserted.market_id_hex,
                  onchainMarketId: upserted.onchain_market_id ?? decoded.onchainMarketId,
                  marketPda: decoded.marketPda,
                  yesMint: decoded.yesMint,
                  noMint: decoded.noMint,
                  creatorAuthority: decoded.creatorAuthority,
                  resolverTrust: trustCheck.summary,
                  entryPrice: leg.side === 'YES' ? decoded.yesPrice : decoded.noPrice,
                  expiryTs: decoded.expiryIso,
                },
                marketRecord: upserted,
                marketAccount: liveAccount,
                needsLiquiditySeed: decoded.lZero <= 0,
              });
              continue;
            }
          }
        }
      }

      // Otherwise, lazily create a new CUSTOM Predict pm-AMM market on Devnet
      if (!this.wardenClient) {
        throw new Error(
          `Cannot lazily create custom market "${leg.question}": WARDEN_KEYPAIR is not configured on the backend.`,
        );
      }

      const bal = await ensureWardenBal();
      if (bal.sol < 0.06) {
        throw new Error(
          `Warden (${this.getWardenPubkey()}) needs at least 0.06 Devnet SOL to initialize "${leg.question}".`,
        );
      }

      const durationSecs = leg.expiryTs
        ? Math.max(600, Math.floor((new Date(leg.expiryTs).getTime() - Date.now()) / 1000))
        : 7 * 24 * 3600;
      const clampedEntry = Math.max(0.05, Math.min(0.95, leg.entryPrice || 0.5));
      const initialYesProb = leg.side === 'YES' ? clampedEntry : 1 - clampedEntry;
      const initialPriceBps = Math.max(500, Math.min(9500, Math.round(initialYesProb * 10_000)));

      const canSeedWithWarden = !params.seedZeroLiquidity && bal.usdc >= DEFAULT_SEED_USDC;
      const created = await this.wardenClient.send.createMarket({
        name: truncateMarketName64(leg.question),
        durationSecs,
        initialPriceBps,
        depositUsdc: canSeedWithWarden ? DEFAULT_SEED_USDC : 0,
      });

      if (canSeedWithWarden) {
        bal.usdc -= DEFAULT_SEED_USDC;
      }
      bal.sol = Math.max(0, bal.sol - 0.045);

      const newPda = new PublicKey(created.marketPda);
      const freshAccount = await this.readClient.fetchMarket(newPda);
      if (!freshAccount) {
        throw new Error(`Created market ${created.marketPda} not found immediately after confirm.`);
      }
      const decoded = toDevnetPmAmmMarket(this.readClient, newPda, freshAccount);

      const sourceType: MarketSourceType = leg.sourceType ?? (leg.pythFeedId ? 'CUSTOM_PYTH' : 'CUSTOM_EVENT');
      const marketIdHex = decoded.marketIdHex || deterministicSlugHex(created.marketPda);
      const selfTrust = this.evaluateAuthority(decoded.creatorAuthority).summary;

      const upserted = await upsertSolMarket({
        market_id_hex: marketIdHex,
        onchain_market_id: decoded.onchainMarketId,
        market_pda: decoded.marketPda,
        vault_pda: decoded.vaultPda,
        yes_mint: decoded.yesMint,
        no_mint: decoded.noMint,
        source_type: sourceType,
        external_condition_id: leg.conditionId || decoded.marketPda,
        question: decoded.question || leg.question,
        yes_price: decoded.yesPrice,
        reserve_yes: decoded.reserveYes,
        reserve_no: decoded.reserveNo,
        liquidity_l0: decoded.lZero,
        expiry_ts: decoded.expiryIso,
        pyth_feed_id: leg.pythFeedId ?? null,
        target_price: leg.targetPrice ?? null,
        creator_authority: decoded.creatorAuthority,
        topic: params.topic ?? null,
        status: 'OPEN',
        init_tx_sig: created.signature,
      });

      await appendAgentLog({
        thesisId: params.thesisId,
        agentRole: 'warden',
        eventType: 'pm_amm_seed',
        message: `Boomer initialized Devnet pm-AMM pool "${decoded.question}" (${decoded.marketPda})${
          canSeedWithWarden ? ` with ${DEFAULT_SEED_USDC} mUSDC LP` : ' (SOL-only init; user LP seed ready)'
        }.`,
        txHash: created.signature,
        metadata: {
          marketId: decoded.onchainMarketId,
          marketPda: decoded.marketPda,
          initialPriceBps,
          seededUsdc: canSeedWithWarden ? DEFAULT_SEED_USDC : 0,
        },
      });

      results.push({
        blueprint: {
          ...leg,
          sourceType,
          marketIdHex,
          onchainMarketId: decoded.onchainMarketId,
          marketPda: decoded.marketPda,
          yesMint: decoded.yesMint,
          noMint: decoded.noMint,
          creatorAuthority: decoded.creatorAuthority,
          resolverTrust: selfTrust,
          expiryTs: decoded.expiryIso,
        },
        marketRecord: upserted,
        marketAccount: freshAccount,
        needsLiquiditySeed: !canSeedWithWarden || decoded.lZero <= 0,
      });
    }

    return results;
  }

  /**
   * Builds any missing DAO / creator mUSDC fee ATAs before swap execution so Phantom transactions never fail on 3012.
   */
  async getMissingFeeAtaInstructions(
    payer: PublicKey,
    creatorAuthorities: PublicKey[],
  ) {
    return buildMissingFeeAtaInstructions({
      connection: this.connection,
      payer,
      collateralMint: this.readClient.collateralMint,
      creatorAuthorities,
    });
  }

  /**
   * Polls Devnet for a confirmed transaction signature via `getSignatureStatuses`,
   * then optionally fetches token balance metadata when node transaction history is enabled.
   */
  async waitForConfirmedTransaction(signature: string, maxAttempts = 12) {
    let confirmed = false;
    for (let i = 0; i < maxAttempts; i++) {
      const statusRes = await this.connection.getSignatureStatuses([signature], {
        searchTransactionHistory: false,
      });
      const status = statusRes.value[0];
      if (status) {
        if (status.err) {
          throw new Error(`On-chain transaction failed: ${JSON.stringify(status.err)}`);
        }
        if (
          status.confirmationStatus === 'confirmed' ||
          status.confirmationStatus === 'finalized'
        ) {
          confirmed = true;
          break;
        }
      }
      if (i < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }

    if (!confirmed) {
      throw new Error(`Transaction ${signature} not confirmed on Devnet yet. Please retry in a few seconds.`);
    }

    try {
      const tx = await this.connection.getTransaction(signature, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      });
      if (tx?.meta?.err) {
        throw new Error(`On-chain transaction failed: ${JSON.stringify(tx.meta.err)}`);
      }
      return tx;
    } catch (err) {
      // OrbitFlare Devnet nodes disable transaction history (-32011); confirmation above already succeeded.
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('-32011') || msg.toLowerCase().includes('transaction history is not available')) {
        return null;
      }
      throw err;
    }
  }

  /**
   * Indexes a confirmed multi-leg swap tx into `sol_theses`, `sol_positions`, `sol_markets`, and `sol_agent_logs`.
   */
  async confirmTradeExecution(params: {
    signature: string;
    userAddress: string;
    thesisId?: string | null;
    onchainThesisId?: string | null;
    action: TradeAction;
    topic: string;
    stance: ThesisStance;
    entryMode: ThesisEntryMode;
    rawText?: string | null;
    isPublic?: boolean;
    amountUsd: number;
    counterTake?: string | null;
    quoteSummary: TradeLegQuoteSummary[];
    legs: ThesisLegBlueprint[];
  }): Promise<{ thesis: ThesisRecord; positions: PositionRecord[] }> {
    const sb = getSupabaseClient();

    // Idempotency guard if same tx sig was already confirmed
    const { data: existingPos } = await sb
      .from('sol_positions')
      .select('*')
      .eq('trade_tx_sig', params.signature);
    if (existingPos && existingPos.length > 0) {
      const thesisId = (existingPos[0] as PositionRecord).thesis_id;
      const existingThesis = await getThesisById(thesisId);
      if (existingThesis) {
        return { thesis: existingThesis, positions: existingPos as PositionRecord[] };
      }
    }

    const tx = await this.waitForConfirmedTransaction(params.signature);

    // Compute exact token deltas per outcome mint received by userAddress
    const mintDeltas = new Map<string, number>();
    const preByIndex = new Map<number, number>();
    for (const pre of tx?.meta?.preTokenBalances ?? []) {
      if (pre.owner === params.userAddress) {
        preByIndex.set(pre.accountIndex, Number(pre.uiTokenAmount.uiAmountString ?? 0));
      }
    }
    for (const post of tx?.meta?.postTokenBalances ?? []) {
      if (post.owner === params.userAddress) {
        const before = preByIndex.get(post.accountIndex) ?? 0;
        const after = Number(post.uiTokenAmount.uiAmountString ?? 0);
        const delta = after - before;
        if (delta > 0) {
          mintDeltas.set(post.mint, (mintDeltas.get(post.mint) ?? 0) + delta);
        }
      }
    }

    let parentThesis: ThesisRecord | null = null;
    if (params.thesisId) {
      parentThesis = await getThesisById(params.thesisId);
    }

    let targetThesis: ThesisRecord;
    const stakeMicro = String(Math.round(params.amountUsd * 1_000_000));

    if (
      parentThesis &&
      parentThesis.status === 'open' &&
      params.action === 'ORIGINAL' &&
      parentThesis.user_address === params.userAddress
    ) {
      await updateThesis(parentThesis.id, {
        status: 'active',
        trade_tx_sig: params.signature,
        legs_blueprint: params.legs,
        counter_take: params.counterTake ?? parentThesis.counter_take ?? null,
      });
      // Update stake amounts and social feed visibility as well
      await sb
        .from('sol_theses')
        .update({
          amount_usd: params.amountUsd,
          stake_usdc_raw: stakeMicro,
          deposit_amount_raw: stakeMicro,
          swap_tx_hash: params.signature,
          position_tx_hash: params.signature,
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
        onchain_thesis_id: params.onchainThesisId || `sol:${params.signature.slice(0, 24)}`,
        user_address: params.userAddress,
        topic: parentThesis?.topic ?? params.topic,
        stance: effectiveStance,
        entry_mode: params.entryMode,
        raw_text: params.rawText ?? parentThesis?.raw_text ?? null,
        is_public: params.action === 'ORIGINAL' ? (params.isPublic ?? true) : false,
        parent_thesis_id: parentThesis?.id ?? null,
        trade_action: params.action,
        counter_take: params.counterTake ?? parentThesis?.counter_take ?? null,
        legs_blueprint: params.legs,
        amount_usd: params.amountUsd,
        stake_usdc_raw: stakeMicro,
        trade_tx_sig: params.signature,
        status: 'active',
      });
    }

    // Refresh live on-chain reserves for all involved markets
    const marketPdas = params.quoteSummary.map((q) => new PublicKey(q.marketPda));
    const freshAccounts = await fetchMarkets(this.readClient, marketPdas).catch(() => []);

    const positionInputs = await Promise.all(
      params.quoteSummary.map(async (q, idx) => {
        const fresh = freshAccounts[idx];
        const pda = new PublicKey(q.marketPda);
        const yesMint = this.readClient.yesMint(pda).toBase58();
        const noMint = this.readClient.noMint(pda).toBase58();
        const outcomeMint = q.side === 'YES' ? yesMint : noMint;
        const observedShares = mintDeltas.get(outcomeMint);
        const shares = observedShares && observedShares > 0 ? observedShares : q.estimatedShares;

        let currentPrice = q.entryPrice;
        if (fresh) {
          const decoded = toDevnetPmAmmMarket(this.readClient, pda, fresh);
          currentPrice = q.side === 'YES' ? decoded.yesPrice : decoded.noPrice;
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

        const wardenKey = this.getWardenPubkey();
        const effectiveCreator =
          fresh?.authority.toBase58() ?? q.creatorAuthority ?? null;
        if (effectiveCreator === wardenKey && q.feeUsdc > 0) {
          const creatorFeeUsdc = Number((q.feeUsdc * 0.5).toFixed(6));
          const dist = await recordStanFeeDistribution({
            marketPda: q.marketPda,
            marketIdHex: q.marketIdHex,
            topic: targetThesis.topic,
            tradeTxSig: params.signature,
            tradeAction: params.action,
            swapVolumeUsdc: q.collateralUsdc,
            creatorFeeUsdc,
          }).catch(() => ({ distributedUsdc: 0, stanCount: 0 }));

          if (dist.distributedUsdc > 0) {
            await appendAgentLog({
              thesisId: targetThesis.id,
              agentRole: 'warden',
              eventType: 'stan_fee',
              message: `Boomer routed ${dist.distributedUsdc.toFixed(4)} mUSDC creator swap fees to ${dist.stanCount} ${targetThesis.topic} Stan LP(s).`,
              txHash: params.signature,
              metadata: {
                marketPda: q.marketPda,
                topic: targetThesis.topic,
                distributedUsdc: dist.distributedUsdc,
                stanCount: dist.stanCount,
              },
            });
          }
        }

        return {
          thesis_id: targetThesis.id,
          onchain_position_id: q.onchainMarketId,
          condition_id: q.conditionId,
          market_slug: q.marketIdHex,
          question: q.question,
          side: q.side,
          entry_price: q.entryPrice,
          current_price: currentPrice,
          collateral_usdc: q.collateralUsdc,
          shares,
          rationale: q.rationale,
          status: 'OPEN' as const,
          market_id_hex: q.marketIdHex,
          onchain_market_id: q.onchainMarketId,
          market_pda: q.marketPda,
          yes_mint: yesMint,
          no_mint: noMint,
          position_pda: outcomeMint,
          user_address: params.userAddress,
          source_type: q.sourceType,
          trade_tx_sig: params.signature,
        };
      }),
    );

    const positions = await insertPositions(positionInputs);

    await appendAgentLog({
      thesisId: targetThesis.id,
      agentRole: 'trader',
      eventType: 'pm_amm_swap',
      message: `Zoomer confirmed ${params.action} bundle on Devnet ($${params.amountUsd.toFixed(
        2,
      )} mUSDC across ${positions.length} Predict pm-AMM pools) for ${params.userAddress.slice(0, 6)}...`,
      txHash: params.signature,
      metadata: {
        action: params.action,
        amountUsd: params.amountUsd,
        positionCount: positions.length,
        marketPdas: params.quoteSummary.map((q) => q.marketPda),
      },
    });

    return { thesis: targetThesis, positions };
  }

  /**
   * Confirms a user-signed sell-early or claim-winnings tx on Devnet and updates `sol_positions`.
   */
  async confirmPositionAction(params: {
    positionId: string;
    action: 'sell' | 'claim';
    signature: string;
    userAddress: string;
  }): Promise<PositionRecord> {
    const pos = await getPositionById(params.positionId);
    if (!pos) {
      throw new Error(`Position ${params.positionId} not found.`);
    }
    const tx = await this.waitForConfirmedTransaction(params.signature);

    // Measure mUSDC delta received by userAddress
    const usdcMint = this.readClient.collateralMint.toBase58();
    const preByIdx = new Map<number, number>();
    for (const pre of tx?.meta?.preTokenBalances ?? []) {
      if (pre.owner === params.userAddress && pre.mint === usdcMint) {
        preByIdx.set(pre.accountIndex, Number(pre.uiTokenAmount.uiAmountString ?? 0));
      }
    }
    let usdcDelta = 0;
    for (const post of tx?.meta?.postTokenBalances ?? []) {
      if (post.owner === params.userAddress && post.mint === usdcMint) {
        const before = preByIdx.get(post.accountIndex) ?? 0;
        const after = Number(post.uiTokenAmount.uiAmountString ?? 0);
        usdcDelta += Math.max(0, after - before);
      }
    }

    const sb = getSupabaseClient();
    const newStatus = params.action === 'sell' ? 'CLOSED' : 'WON';
    const payout = usdcDelta > 0 ? Number(usdcDelta.toFixed(6)) : Number((pos.shares * pos.current_price).toFixed(6));

    const { data, error } = await sb
      .from('sol_positions')
      .update({
        status: newStatus,
        payout_usdc: payout,
        settlement_tx_hash: params.signature,
        claim_tx_sig: params.signature,
        updated_at: new Date().toISOString(),
      })
      .eq('id', pos.id)
      .select('*')
      .single();

    if (error) throw new Error(`Failed updating position ${pos.id}: ${error.message}`);

    await appendAgentLog({
      thesisId: pos.thesis_id,
      agentRole: 'trader',
      eventType: params.action === 'sell' ? 'pm_amm_sell' : 'pm_amm_claim',
      message: `Zoomer confirmed ${params.action} for "${pos.question}" -> ${payout.toFixed(2)} mUSDC.`,
      txHash: params.signature,
      metadata: { positionId: pos.id, payoutUsdc: payout, action: params.action },
    });

    if (params.action === 'sell' && pos.market_pda && payout > 0) {
      const { data: mktRow } = await sb
        .from('sol_markets')
        .select('creator_authority, market_id_hex, topic')
        .eq('market_pda', pos.market_pda)
        .maybeSingle();
      const creatorAuth = (mktRow as { creator_authority?: string | null } | null)?.creator_authority;
      if (creatorAuth === this.getWardenPubkey()) {
        const grossUsdc = payout / 0.98;
        const creatorFeeUsdc = Number((grossUsdc * 0.01).toFixed(6));
        await recordStanFeeDistribution({
          marketPda: pos.market_pda,
          marketIdHex: pos.market_id_hex || pos.market_slug,
          topic: (mktRow as { topic?: string | null } | null)?.topic ?? null,
          tradeTxSig: params.signature,
          tradeAction: 'SELL',
          swapVolumeUsdc: grossUsdc,
          creatorFeeUsdc,
        }).catch(() => undefined);
      }
    }

    return data as PositionRecord;
  }

  /**
   * Transfers accrued mUSDC creator-fee rebates from Boomer (Warden) to a Stan LP wallet.
   */
  async transferWardenUsdcToUser(userPubkey: PublicKey, amountUsdc: number): Promise<string | null> {
    const micro = Math.floor(amountUsdc * 1_000_000);
    if (micro <= 0) return null;
    if (!this.wardenKeypair) {
      throw new Error('Warden keypair not configured to distribute mUSDC Stan fees.');
    }
    const bal = await this.getWardenBalances();
    if (bal.usdc < amountUsdc) {
      throw new Error(
        `Boomer fee vault balance (${bal.usdc.toFixed(2)} mUSDC) is below ${amountUsdc.toFixed(2)} mUSDC.`,
      );
    }

    const mint = this.readClient.collateralMint;
    const wardenAta = getAssociatedTokenAddressSync(
      mint,
      this.wardenKeypair.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    const userAta = getAssociatedTokenAddressSync(
      mint,
      userPubkey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    const instructions = [
      createAssociatedTokenAccountIdempotentInstruction(
        this.wardenKeypair.publicKey,
        userAta,
        userPubkey,
        mint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
      createTransferInstruction(
        wardenAta,
        userAta,
        this.wardenKeypair.publicKey,
        BigInt(micro),
        [],
        TOKEN_PROGRAM_ID,
      ),
    ];

    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
    const msg = new TransactionMessage({
      payerKey: this.wardenKeypair.publicKey,
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message();
    const tx = new VersionedTransaction(msg);
    tx.sign([this.wardenKeypair]);
    const sig = await this.connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await this.connection.confirmTransaction(
      { signature: sig, blockhash, lastValidBlockHeight },
      'confirmed',
    );
    return sig;
  }

  /**
   * Sends up to 25 mUSDC + 0.015 Devnet SOL (when SOL < 0.01) from Boomer (Warden)
   * in a single transaction so Demo Wallets and new users can trade immediately.
   */
  async fundOnboardingWallet(
    userPubkey: PublicKey,
    opts?: { targetUsdc?: number; minSol?: number; topUpSol?: number },
  ): Promise<{
    signature: string | null;
    amount: number;
    solAmount: number;
    alreadyFunded: boolean;
  }> {
    if (!this.wardenKeypair) {
      throw new Error('Warden keypair not configured for onboarding faucet.');
    }

    const targetUsdc = opts?.targetUsdc ?? 25;
    const minSol = opts?.minSol ?? 0.01;
    const topUpSol = opts?.topUpSol ?? 0.015;
    const mint = this.readClient.collateralMint;

    const [wardenBal, userBal] = await Promise.all([
      this.getWardenBalances(),
      getWalletBalances(this.connection, userPubkey, mint),
    ]);

    const needUsdc =
      userBal.usdc < targetUsdc ? Number((targetUsdc - userBal.usdc).toFixed(6)) : 0;
    const needSol = userBal.sol < minSol ? topUpSol : 0;

    if (needUsdc <= 0 && needSol <= 0) {
      return {
        signature: null,
        amount: 0,
        solAmount: 0,
        alreadyFunded: true,
      };
    }

    if (needUsdc > 0 && wardenBal.usdc < needUsdc) {
      throw new Error(
        `Warden mUSDC balance (${wardenBal.usdc.toFixed(2)}) is below ${needUsdc.toFixed(2)} mUSDC.`,
      );
    }
    if (wardenBal.sol < needSol + 0.02) {
      throw new Error(
        `Warden Devnet SOL balance (${wardenBal.sol.toFixed(3)}) is too low to fund onboarding.`,
      );
    }

    const instructions: TransactionInstruction[] = [];
    if (needSol > 0) {
      instructions.push(
        SystemProgram.transfer({
          fromPubkey: this.wardenKeypair.publicKey,
          toPubkey: userPubkey,
          lamports: Math.round(needSol * LAMPORTS_PER_SOL),
        }),
      );
    }

    const microUsdc = Math.floor(needUsdc * 1_000_000);
    if (microUsdc > 0) {
      const wardenAta = getAssociatedTokenAddressSync(
        mint,
        this.wardenKeypair.publicKey,
        false,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      const userAta = getAssociatedTokenAddressSync(
        mint,
        userPubkey,
        false,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      instructions.push(
        createAssociatedTokenAccountIdempotentInstruction(
          this.wardenKeypair.publicKey,
          userAta,
          userPubkey,
          mint,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
        createTransferInstruction(
          wardenAta,
          userAta,
          this.wardenKeypair.publicKey,
          BigInt(microUsdc),
          [],
          TOKEN_PROGRAM_ID,
        ),
      );
    }

    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
    const msg = new TransactionMessage({
      payerKey: this.wardenKeypair.publicKey,
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message();
    const tx = new VersionedTransaction(msg);
    tx.sign([this.wardenKeypair]);
    const sig = await this.connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await this.connection.confirmTransaction(
      { signature: sig, blockhash, lastValidBlockHeight },
      'confirmed',
    );

    return {
      signature: sig,
      amount: microUsdc / 1_000_000,
      solAmount: needSol,
      alreadyFunded: false,
    };
  }

  /**
   * Resolves a warden-owned expired market on Devnet (or syncs an already-resolved market) into Supabase.
   */
  async settleMarket(params: {
    marketKey: string;
    side: 'yes' | 'no';
    reason?: string;
  }): Promise<{
    marketPda: string;
    status: MarketStatus;
    resolveTxSig: string | null;
    updatedPositions: number;
  }> {
    const sb = getSupabaseClient();
    let marketRow: SolMarketRecord | null = null;

    const { data: byHex } = await sb
      .from('sol_markets')
      .select('*')
      .or(`id.eq.${params.marketKey},market_id_hex.eq.${params.marketKey},market_pda.eq.${params.marketKey}`)
      .maybeSingle();
    if (byHex) marketRow = byHex as SolMarketRecord;

    const marketPdaStr = marketRow?.market_pda || params.marketKey;
    const marketPda = new PublicKey(marketPdaStr);
    let acct = await this.readClient.fetchMarket(marketPda);
    if (!acct) {
      throw new Error(`Market ${marketPdaStr} not found on Devnet.`);
    }

    let state = marketState(acct);
    let resolveTxSig: string | null = null;

    if (!state.resolved) {
      if (!state.expired) {
        throw new Error(
          `Market "${marketRow?.question ?? marketPdaStr}" has ${state.secondsLeft}s remaining until endTs; Predict pm-AMM allows resolveMarket only after expiry.`,
        );
      }
      if (!this.wardenClient || !this.wardenKeypair) {
        throw new Error('WARDEN_KEYPAIR is required to resolve markets on-chain.');
      }
      if (!acct.authority.equals(this.wardenKeypair.publicKey)) {
        throw new Error(
          `Market authority is ${acct.authority.toBase58()}, not Boomer (${this.wardenKeypair.publicKey.toBase58()}). External markets resolve via their creator.`,
        );
      }
      resolveTxSig = await this.wardenClient.send.resolveMarket(marketPda, params.side);
      acct = (await this.readClient.fetchMarket(marketPda)) ?? acct;
      state = marketState(acct);
    }

    const winnerSide: PositionSide =
      state.winner === 'no' ? 'NO' : state.winner === 'yes' ? 'YES' : params.side === 'no' ? 'NO' : 'YES';
    const resolvedStatus: MarketStatus = winnerSide === 'YES' ? 'RESOLVED_YES' : 'RESOLVED_NO';

    if (marketRow) {
      await updateSolMarketStatus(marketRow.market_id_hex, resolvedStatus);
    } else {
      await updateSolMarketStatus(marketIdToHex(acct.marketId.toString()), resolvedStatus);
    }

    const updatedPositions = await this.claimAndCreditResolvedMarketPositions(
      marketPdaStr,
      winnerSide,
    );

    await appendAgentLog({
      agentRole: 'warden',
      eventType: 'settlement',
      message: `Boomer settled market ${marketPdaStr} -> ${winnerSide} (${updatedPositions} positions updated)${
        params.reason ? ` [${params.reason}]` : ''
      }.`,
      txHash: resolveTxSig,
      metadata: {
        marketPda: marketPdaStr,
        winnerSide,
        updatedPositions,
        ...(params.reason ? { oracleReason: params.reason } : {}),
      },
    });

    return {
      marketPda: marketPdaStr,
      status: resolvedStatus,
      resolveTxSig,
      updatedPositions,
    };
  }

  /**
   * Redeems all winning outcome tokens held by WARDEN_KEYPAIR for a resolved market into mUSDC.
   */
  async claimWardenOutcomeSharesOnChain(
    marketPda: PublicKey,
    winnerSide: PositionSide,
  ): Promise<string | null> {
    if (!this.wardenKeypair) return null;
    const acct = await this.readClient.fetchMarket(marketPda).catch(() => null);
    if (!acct) return null;

    const wardenPub = this.wardenKeypair.publicKey;
    const yesMint = this.readClient.yesMint(marketPda);
    const noMint = this.readClient.noMint(marketPda);
    const winMint = winnerSide === 'YES' ? yesMint : noMint;
    const winAta = getAssociatedTokenAddressSync(
      winMint,
      wardenPub,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    const winInfo = await this.connection.getAccountInfo(winAta, 'confirmed').catch(() => null);
    const winBalance =
      winInfo && winInfo.data.length >= 72 ? Number(winInfo.data.readBigUInt64LE(64)) : 0;
    if (winBalance <= 0) return null;

    const preIxs = [acct.collateralMint, yesMint, noMint].map((mint) => {
      const ata = getAssociatedTokenAddressSync(
        mint,
        wardenPub,
        false,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      return createAssociatedTokenAccountIdempotentInstruction(
        wardenPub,
        ata,
        wardenPub,
        mint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
    });

    const claimIx = await this.readClient.ix.claimWinnings({
      signer: wardenPub,
      market: marketPda,
      collateralMint: acct.collateralMint,
    });

    const built = await compileInstructionsToV0Tx({
      connection: this.connection,
      payer: wardenPub,
      instructions: [...preIxs, claimIx],
      computeUnitLimit: PM_AMM_HEAVY_COMPUTE_UNITS,
    });
    built.tx.sign([this.wardenKeypair]);
    const sig = await sendSignedV0TxWithLogs(this.connection, built.tx);
    await this.connection.confirmTransaction(sig, 'confirmed');
    return sig;
  }

  /**
   * Marks open/unclaimed positions on a resolved market as WON/LOST, redeems Boomer's
   * on-chain winning shares, and atomically credits deposit-funded winners' Doblo balances.
   */
  async claimAndCreditResolvedMarketPositions(
    marketPdaStr: string,
    winnerSide: PositionSide,
  ): Promise<number> {
    const sb = getSupabaseClient();
    const { data: candidates, error } = await sb
      .from('sol_positions')
      .select('*')
      .eq('market_pda', marketPdaStr)
      .or('status.eq.OPEN,and(status.eq.WON,claim_tx_sig.is.null)');

    if (error) {
      throw new Error(`Failed loading positions for ${marketPdaStr}: ${error.message}`);
    }

    const rows = (candidates ?? []) as PositionRecord[];
    if (rows.length === 0) return 0;

    const nowIso = new Date().toISOString();
    const thesisIds = Array.from(new Set(rows.map((r) => r.thesis_id)));
    const { data: thesisRows } = await sb
      .from('sol_theses')
      .select('id, user_address, funding_source')
      .in('id', thesisIds);
    const thesisById = new Map<
      string,
      { id: string; user_address: string; funding_source?: string | null }
    >();
    for (const t of (thesisRows ?? []) as Array<{
      id: string;
      user_address: string;
      funding_source?: string | null;
    }>) {
      thesisById.set(t.id, t);
    }

    const losers: PositionRecord[] = [];
    const depositWinners: Array<{ pos: PositionRecord; userAddress: string }> = [];
    const legacyWinners: PositionRecord[] = [];

    for (const pos of rows) {
      const won = pos.side === winnerSide;
      if (!won) {
        losers.push(pos);
        continue;
      }
      const parent = thesisById.get(pos.thesis_id);
      const userAddress = pos.user_address || parent?.user_address || null;
      const isDepositFunded = parent?.funding_source === 'deposit_balance';
      if (isDepositFunded && userAddress) {
        depositWinners.push({ pos, userAddress });
      } else {
        legacyWinners.push(pos);
      }
    }

    let updatedCount = 0;

    for (const pos of losers) {
      if (pos.status === 'OPEN') {
        await sb
          .from('sol_positions')
          .update({
            status: 'LOST',
            current_price: 0,
            payout_usdc: 0,
            updated_at: nowIso,
          })
          .eq('id', pos.id)
          .eq('status', 'OPEN');
        updatedCount++;
      }
    }

    for (const pos of legacyWinners) {
      if (pos.status === 'OPEN') {
        await sb
          .from('sol_positions')
          .update({
            status: 'WON',
            current_price: 1,
            payout_usdc: pos.shares,
            updated_at: nowIso,
          })
          .eq('id', pos.id)
          .eq('status', 'OPEN');
        updatedCount++;
      }
    }

    if (depositWinners.length > 0) {
      let claimSig: string | null = null;
      try {
        claimSig = await this.claimWardenOutcomeSharesOnChain(
          new PublicKey(marketPdaStr),
          winnerSide,
        );
      } catch (claimErr) {
        console.warn(`Boomer on-chain claim warning for ${marketPdaStr}:`, claimErr);
      }

      const usdcMint = this.readClient.collateralMint.toBase58();
      const markerSig = claimSig ?? 'vault_credited';

      for (const { pos, userAddress } of depositWinners) {
        const { data: claimedRows, error: claimUpdErr } = await sb
          .from('sol_positions')
          .update({
            status: 'WON',
            current_price: 1,
            payout_usdc: pos.shares,
            claim_tx_sig: markerSig,
            settlement_tx_hash: markerSig,
            updated_at: new Date().toISOString(),
          })
          .eq('id', pos.id)
          .is('claim_tx_sig', null)
          .select('*');

        if (claimUpdErr || !claimedRows || claimedRows.length === 0) {
          continue;
        }

        updatedCount++;
        const payoutUsdc = Number(Number(pos.shares).toFixed(6));
        const payoutRaw = Math.floor(payoutUsdc * 1_000_000);
        if (payoutRaw <= 0) continue;

        const inserted = await insertSolWalletTransaction({
          user_address: userAddress,
          type: 'winnings_credit',
          token_address: usdcMint,
          token_symbol: 'USDC',
          usdc_amount_raw: payoutRaw,
          usd_amount: payoutUsdc,
          onchain_deposit_id: `claim:${pos.id}`,
          tx_hash: null,
          credit_tx_hash: claimSig,
          reference_id: pos.id,
          status: 'completed',
          metadata: {
            source: 'market_settlement',
            positionId: pos.id,
            marketPda: marketPdaStr,
          },
        });

        if (!inserted.duplicate) {
          await creditSolWalletBalance(userAddress, payoutRaw);
          await appendAgentLog({
            thesisId: pos.thesis_id,
            agentRole: 'warden',
            eventType: 'pm_amm_claim',
            message: `Boomer auto-credited $${payoutUsdc.toFixed(2)} mUSDC winnings for "${pos.question}" to ${userAddress.slice(0, 6)}... Doblo balance.`,
            txHash: claimSig,
            metadata: {
              positionId: pos.id,
              payoutUsdc,
              userAddress,
              marketPda: marketPdaStr,
            },
          });
        }
      }
    }

    for (const thesisId of thesisIds) {
      const siblingPositions = await getPositionsByThesisId(thesisId);
      if (siblingPositions.length > 0 && siblingPositions.every((p) => p.status !== 'OPEN')) {
        await updateThesis(thesisId, { status: 'settled' }).catch(() => undefined);
      }
    }

    return updatedCount;
  }

  /**
   * Manual claim fallback for a winning deposit-funded position: ensures on-chain redemption
   * and credits the user's Doblo balance idempotently.
   */
  async claimAndCreditSinglePosition(params: {
    positionId: string;
    userAddress: string;
  }): Promise<{
    ok: boolean;
    position: PositionRecord;
    payoutUsdc: number;
    signature: string | null;
    account: WalletAccountSummary;
  }> {
    const pos = await getPositionById(params.positionId);
    if (!pos) throw new HttpError(404, `Position ${params.positionId} not found.`);
    if (!pos.market_pda) throw new HttpError(400, `Position ${params.positionId} has no market_pda.`);

    const parent = await getThesisById(pos.thesis_id);
    const owner = pos.user_address || parent?.user_address || null;
    if (owner !== params.userAddress) {
      throw new HttpError(403, 'You do not own this position.');
    }
    if (parent?.funding_source && parent.funding_source !== 'deposit_balance') {
      throw new HttpError(
        400,
        'Legacy on-wallet positions must be claimed directly from your external wallet.',
      );
    }

    const marketPda = new PublicKey(pos.market_pda);
    const acct = await this.readClient.fetchMarket(marketPda);
    if (!acct) throw new HttpError(404, `Market ${pos.market_pda} not found on Devnet.`);

    const st = marketState(acct);
    if (!st.resolved || !st.winner) {
      throw new HttpError(400, `Market ${pos.market_pda} is not resolved on-chain yet.`);
    }

    const winnerSide: PositionSide = st.winner === 'yes' ? 'YES' : 'NO';
    if (winnerSide !== pos.side) {
      throw new HttpError(400, `Position side ${pos.side} lost (winning side is ${winnerSide}).`);
    }

    await this.claimAndCreditResolvedMarketPositions(pos.market_pda, winnerSide);

    const refreshed = (await getPositionById(pos.id)) ?? pos;
    const accountRow = await ensureSolWalletAccount(params.userAddress);
    const sig =
      refreshed.claim_tx_sig && refreshed.claim_tx_sig !== 'vault_credited'
        ? refreshed.claim_tx_sig
        : null;

    return {
      ok: true,
      position: refreshed,
      payoutUsdc: Number(refreshed.payout_usdc ?? refreshed.shares ?? 0),
      signature: sig,
      account: formatWalletAccountSummary(accountRow),
    };
  }

  async getOracleStatus() {
    const spotQuotes = await Promise.all(
      ['BTC', 'ETH', 'SOL', 'GOLD'].map((sym) => fetchSpotPrice(sym).catch(() => null)),
    );
    return {
      priceOracleMode: getPriceOracleMode(),
      feeds: {
        pmAmmDevnet: true,
        polymarketGamma: true,
        kalshiPublic: true,
        jupiterPredict: isJupiterPredictConfigured(),
        pythHermesAuthenticated: isPythHermesKeyConfigured(),
        spotFallback: true,
      },
      spotQuotes: spotQuotes.filter((q): q is NonNullable<typeof q> => Boolean(q)),
    };
  }

  private async resolveOracleOutcomeForMarket(
    row: SolMarketRecord,
  ): Promise<{ side: 'yes' | 'no'; reason: string } | null> {
    if (row.source_type === 'CUSTOM_PYTH' && row.pyth_feed_id && row.target_price !== null) {
      const evalRes = await evaluatePythThresholdOutcome({
        pythFeedId: row.pyth_feed_id,
        targetPrice: Number(row.target_price),
        question: row.question,
      }).catch(() => null);
      if (evalRes) {
        return {
          side: evalRes.side,
          reason: `${evalRes.symbol}=$${evalRes.spotPrice.toFixed(2)} vs $${Number(
            row.target_price,
          ).toFixed(2)} (${evalRes.source})`,
        };
      }
    }

    const extId = row.external_condition_id?.trim() ?? '';
    if (!extId) return null;

    if (extId.startsWith('kalshi:')) {
      const kq = await fetchKalshiMarketQuote(extId).catch(() => null);
      if (kq?.result === 'yes' || kq?.result === 'no') {
        return { side: kq.result, reason: `Kalshi (${kq.ticker}) settled ${kq.result.toUpperCase()}` };
      }
      return null;
    }

    if (extId.startsWith('jup:')) {
      const jq = await fetchJupiterPredictMarketQuote(extId).catch(() => null);
      if (jq?.result === 'yes' || jq?.result === 'no') {
        return { side: jq.result, reason: `Jupiter Predict (${jq.marketId}) settled ${jq.result.toUpperCase()}` };
      }
      return null;
    }

    if (extId.startsWith('0x')) {
      const pq = await fetchLiveMarketQuote({ conditionId: extId }).catch(() => null);
      if (pq?.closed) {
        if (pq.yesPrice >= 0.98) {
          return { side: 'yes', reason: 'Polymarket Gamma resolved YES' };
        }
        if (pq.yesPrice <= 0.02) {
          return { side: 'no', reason: 'Polymarket Gamma resolved NO' };
        }
      }
    }

    return null;
  }

  /**
   * Automatically settles expired `OPEN` warden-owned Devnet pm-AMM markets whose external oracle
   * (Pyth/spot threshold, Kalshi, Jupiter Predict, or Polymarket Gamma) has a deterministic result.
   */
  async autoSettleExpiredMarkets() {
    if (this.autoSettleInFlight) return this.autoSettleInFlight;

    this.autoSettleInFlight = (async () => {
      const settled: Array<{
        marketPda: string;
        question: string;
        side: 'yes' | 'no';
        reason: string;
        txSig: string | null;
      }> = [];

      if (!this.wardenClient || !this.wardenKeypair) {
        return { checked: 0, settledCount: 0, settled };
      }

      const sb = getSupabaseClient();
      const nowIso = new Date().toISOString();
      const { data, error } = await sb
        .from('sol_markets')
        .select('*')
        .eq('status', 'OPEN')
        .lte('expiry_ts', nowIso)
        .order('expiry_ts', { ascending: true })
        .limit(20);

      if (error || !data || data.length === 0) {
        return { checked: 0, settledCount: 0, settled };
      }

      const rows = data as SolMarketRecord[];
      for (const row of rows) {
        try {
          const pda = new PublicKey(row.market_pda);
          const acct = await this.readClient.fetchMarket(pda);
          if (!acct) continue;

          const st = marketState(acct);
          if (st.resolved && st.winner) {
            const res = await this.settleMarket({
              marketKey: row.market_pda,
              side: st.winner,
              reason: 'Synced already-resolved on-chain market',
            });
            settled.push({
              marketPda: row.market_pda,
              question: row.question,
              side: st.winner,
              reason: 'On-chain resolved',
              txSig: res.resolveTxSig,
            });
            continue;
          }

          if (!st.expired || !acct.authority.equals(this.wardenKeypair.publicKey)) {
            continue;
          }

          const outcome = await this.resolveOracleOutcomeForMarket(row);
          if (!outcome) continue;

          const res = await this.settleMarket({
            marketKey: row.market_pda,
            side: outcome.side,
            reason: outcome.reason,
          });
          settled.push({
            marketPda: row.market_pda,
            question: row.question,
            side: outcome.side,
            reason: outcome.reason,
            txSig: res.resolveTxSig,
          });
        } catch (err) {
          console.warn(`Boomer autoSettleExpiredMarkets skipped ${row.market_pda}:`, err);
        }
      }

      return { checked: rows.length, settledCount: settled.length, settled };
    })().finally(() => {
      this.autoSettleInFlight = null;
    });

    return this.autoSettleInFlight;
  }

  /**
   * Refreshes mark-to-market prices & resolved state for all open Solana positions in 1 batched RPC call.
   */
  async syncOpenPositions(): Promise<void> {
    try {
      const open = await getOpenPositions();
      if (open.length === 0) return;

      const uniquePdaStrings = Array.from(
        new Set(open.map((p) => p.market_pda).filter((v): v is string => Boolean(v))),
      );
      if (uniquePdaStrings.length === 0) return;

      const pdaPubkeys = uniquePdaStrings.map((s) => new PublicKey(s));
      const accounts = await fetchMarkets(this.readClient, pdaPubkeys);
      const sb = getSupabaseClient();

      const byPda = new Map<string, DevnetPmAmmMarket>();
      uniquePdaStrings.forEach((pdaStr, idx) => {
        const acct = accounts[idx];
        if (!acct) return;
        byPda.set(pdaStr, toDevnetPmAmmMarket(this.readClient, pdaPubkeys[idx], acct));
      });

      for (const decoded of byPda.values()) {
        const status: MarketStatus =
          decoded.winner === 'yes'
            ? 'RESOLVED_YES'
            : decoded.winner === 'no'
              ? 'RESOLVED_NO'
              : 'OPEN';
        await sb
          .from('sol_markets')
          .update({
            yes_price: decoded.yesPrice,
            reserve_yes: decoded.reserveYes,
            reserve_no: decoded.reserveNo,
            status,
            updated_at: new Date().toISOString(),
          })
          .eq('market_pda', decoded.marketPda);
      }

      const resolvedMarketsToCredit = new Map<string, PositionSide>();
      for (const pos of open) {
        if (!pos.market_pda) continue;
        const decoded = byPda.get(pos.market_pda);
        if (!decoded) continue;

        if (decoded.resolved && decoded.winner) {
          const winnerSide: PositionSide = decoded.winner === 'yes' ? 'YES' : 'NO';
          resolvedMarketsToCredit.set(pos.market_pda, winnerSide);
        } else {
          const livePrice = pos.side === 'YES' ? decoded.yesPrice : decoded.noPrice;
          if (Math.abs(livePrice - pos.current_price) > 0.002) {
            await updatePositionPrice(pos.id, livePrice);
          }
        }
      }

      for (const [marketPdaStr, winnerSide] of resolvedMarketsToCredit.entries()) {
        await this.claimAndCreditResolvedMarketPositions(marketPdaStr, winnerSide).catch(
          (err) => {
            console.warn(`Boomer syncOpenPositions settlement credit warning (${marketPdaStr}):`, err);
          },
        );
      }
    } catch (err) {
      console.error('Boomer syncOpenPositions warning:', err);
    }
  }

  async seedDailyTheses(opts?: {
    count?: number;
    force?: boolean;
  }): Promise<SeedDailyThesesResult> {
    if (this.thesisSeedInFlight) {
      return this.thesisSeedInFlight;
    }
    this.thesisSeedInFlight = seedDailyMarketTheses({
      warden: this,
      count: opts?.count,
      force: opts?.force,
    }).finally(() => {
      this.thesisSeedInFlight = null;
    });
    return this.thesisSeedInFlight;
  }

  async startBackgroundLoops(): Promise<void> {
    // Warm the shared topic index from Supabase so restarts serve cached theses immediately.
    void this.topicIndex.loadFromStore();

    const initialTopics = this.topicCatalog.refreshTopics().catch((err) => {
      console.error('Initial topic catalog refresh error:', err);
      return null;
    });
    const initialDevnet = this.getActiveDevnetMarkets(true).catch((err) => {
      console.error('Initial Devnet pm-AMM market scan error:', err);
      return [];
    });

    void Promise.all([initialTopics, initialDevnet])
      .then(() => this.topicIndex.loadFromStore())
      .then(() => this.topicIndex.refresh())
      .catch((err) => {
        console.error('Initial topic index build error:', err);
      });

    if (isThesisSeedingEnabled()) {
      void initialTopics
        .then(() => Promise.all([this.seedDailyTheses(), getDailyThesisPrompts()]))
        .then(([res, promptsRes]) => {
          if (!res.skipped) {
            console.log(
              `[thesis-seeder] Seeded ${res.createdCount} daily theses (${res.dateUtc}), retired ${res.retiredCount}.`,
            );
          }
          console.log(
            `[thesis-prompts] Loaded ${promptsRes.prompts.length} daily prompts (${promptsRes.dateUtc}, source=${promptsRes.source}).`,
          );
        })
        .catch((err) => {
          console.error('Initial daily thesis seeding error:', err);
        });

      const seedIntervalMs = getThesisSeedIntervalMs();
      this.thesisSeedTimer = setInterval(() => {
        void Promise.all([this.seedDailyTheses(), getDailyThesisPrompts()])
          .then(([res, promptsRes]) => {
            if (!res.skipped) {
              console.log(
                `[thesis-seeder] Scheduled seed created ${res.createdCount} theses (${res.dateUtc}), retired ${res.retiredCount}.`,
              );
            }
            console.log(
              `[thesis-prompts] Refreshed ${promptsRes.prompts.length} daily prompts (${promptsRes.dateUtc}, source=${promptsRes.source}).`,
            );
          })
          .catch((err) => {
            console.error('Scheduled daily thesis seeding error:', err);
          });
      }, seedIntervalMs);
    } else {
      void getDailyThesisPrompts().catch((err) => {
        console.error('Initial daily thesis prompts error:', err);
      });
    }

    const topicIntervalMs = getTopicRefreshIntervalMs();
    this.topicTimer = setInterval(() => {
      void this.topicCatalog
        .refreshTopics()
        .then(() => this.topicIndex.refresh())
        .catch((err) => {
          console.error('Periodic topic catalog / index refresh error:', err);
        });
    }, topicIntervalMs);

    this.positionSyncTimer = setInterval(() => {
      void this.syncOpenPositions().catch((err) => {
        console.error('Periodic position sync error:', err);
      });
      void this.autoSettleExpiredMarkets()
        .then(() => rotateStaleStanPositions({ warden: this }))
        .catch((err) => {
          console.error('Periodic oracle auto-settlement / Stan rotation error:', err);
        });
    }, POSITION_SYNC_INTERVAL_MS);
  }

  stopBackgroundLoops(): void {
    if (this.topicTimer) clearInterval(this.topicTimer);
    if (this.positionSyncTimer) clearInterval(this.positionSyncTimer);
    if (this.thesisSeedTimer) clearInterval(this.thesisSeedTimer);
    this.topicTimer = null;
    this.positionSyncTimer = null;
    this.thesisSeedTimer = null;
  }
}
