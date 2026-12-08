import type { AgentRole } from './solana.js';

export type ThesisStance = 'doom' | 'bloom';
export type ThesisEntryMode = 'tweet' | 'quick';
export type TradeAction = 'ORIGINAL' | 'APE' | 'FADE';
export type ThesisStatus =
  | 'open'
  | 'queued'
  | 'analyzing'
  | 'swapping'
  | 'active'
  | 'settled'
  | 'failed';
export type PositionSide = 'YES' | 'NO';
export type PositionStatus = 'OPEN' | 'WON' | 'LOST' | 'CLOSED';
export type MarketSourceType = 'MIRRORED' | 'CUSTOM_PYTH' | 'CUSTOM_EVENT';
export type MarketStatus = 'OPEN' | 'RESOLVED_YES' | 'RESOLVED_NO';
export type ResolverTrustTier = 'SELF' | 'VERIFIED' | 'SCORED' | 'UNTRUSTED' | 'BLOCKED';
export type ResolverPolicyMode = 'strict' | 'reputation' | 'open';

export interface ResolverTrustSummary {
  authority: string;
  tier: ResolverTrustTier;
  trustScore: number;
  resolvedMarkets: number;
  expiredMarkets: number;
  abandonedMarkets: number;
  oracleMismatches: number;
}

export interface ResolverReputationRecord {
  authority_pubkey: string;
  tier: ResolverTrustTier;
  trust_score: number;
  total_markets: number;
  expired_markets: number;
  resolved_markets: number;
  abandoned_markets: number;
  active_markets: number;
  oracle_checked_markets: number;
  oracle_mismatches: number;
  avg_resolve_delay_secs: number | null;
  total_active_liquidity_usdc: number;
  last_audited_at: string;
  notes: string | null;
  created_at?: string;
  updated_at?: string;
}

export type AgentEventType =
  | 'gamma_scan'
  | 'llm_mapping'
  | 'critic_audit'
  | 'pm_amm_seed'
  | 'pm_amm_swap'
  | 'pm_amm_sell'
  | 'pm_amm_claim'
  | 'stan_deposit'
  | 'stan_claim'
  | 'stan_exit'
  | 'stan_fee'
  | 'stan_rotate'
  | 'faucet_mint'
  | 'wallet_deposit'
  | 'wallet_withdraw'
  | 'settlement'
  | 'thesis_seed';

export type CriticVerdict = 'APPROVED' | 'ADJUSTED' | 'REJECTED';

export interface SupportedSolanaAsset {
  symbol: string;
  name: string;
  mint: string;
  isNative?: boolean;
  decimals: number;
}

export interface SolMarketRecord {
  id: string;
  market_id_hex: string;
  onchain_market_id?: number | null;
  market_pda: string;
  vault_pda: string;
  yes_mint?: string | null;
  no_mint?: string | null;
  source_type: MarketSourceType;
  external_condition_id: string | null;
  question: string;
  yes_price: number;
  reserve_yes: number;
  reserve_no: number;
  liquidity_l0: number;
  expiry_ts: string;
  pyth_feed_id: string | null;
  target_price: number | null;
  creator_authority?: string | null;
  topic?: string | null;
  status: MarketStatus;
  init_tx_sig: string | null;
  created_at: string;
  updated_at: string;
}

export interface ThesisLegBlueprint {
  conditionId: string;
  marketSlug: string;
  question: string;
  side: PositionSide;
  entryPrice: number;
  weightBps: number;
  rationale: string;
  sourceType?: MarketSourceType;
  marketIdHex?: string;
  onchainMarketId?: number | null;
  marketPda?: string | null;
  yesMint?: string | null;
  noMint?: string | null;
  creatorAuthority?: string | null;
  resolverTrust?: ResolverTrustSummary | null;
  pythFeedId?: string | null;
  targetPrice?: number | null;
  expiryTs?: string | null;
}

export interface ThesisRecord {
  id: string;
  onchain_thesis_id: string;
  user_address: string;
  topic: string;
  stance: ThesisStance;
  entry_mode?: ThesisEntryMode;
  raw_text?: string | null;
  is_public?: boolean;
  parent_thesis_id?: string | null;
  trade_action?: TradeAction;
  counter_take?: string | null;
  legs_blueprint?: ThesisLegBlueprint[] | null;
  deposit_token: string | null;
  deposit_amount_raw: string | null;
  deposit_tx_hash: string | null;
  amount_usd?: number | null;
  stake_usdc_raw?: string | null;
  funding_source?: string | null;
  swap_tx_hash: string | null;
  position_tx_hash: string | null;
  trade_tx_sig?: string | null;
  status: ThesisStatus;
  created_at: string;
}

export interface PositionRecord {
  id: string;
  thesis_id: string;
  onchain_position_id: number | null;
  condition_id: string;
  market_slug: string;
  question: string;
  side: PositionSide;
  entry_price: number;
  current_price: number;
  collateral_usdc: number;
  shares: number;
  rationale: string;
  status: PositionStatus;
  payout_usdc: number | null;
  settlement_tx_hash: string | null;
  market_id_hex?: string | null;
  onchain_market_id?: number | null;
  market_pda?: string | null;
  yes_mint?: string | null;
  no_mint?: string | null;
  position_pda?: string | null;
  user_address?: string | null;
  source_type?: MarketSourceType | null;
  trade_tx_sig?: string | null;
  claim_tx_sig?: string | null;
  updated_at: string;
}

export interface AgentLogRecord {
  id: string;
  thesis_id: string | null;
  agent_role: AgentRole;
  event_type: AgentEventType;
  message: string;
  tx_hash: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ScoutMarketPick {
  conditionId: string;
  marketSlug: string;
  question: string;
  side: PositionSide;
  entryPrice: number;
  weightBps: number;
  rationale: string;
  liquidity: number;
  volume24hr: number;
  exposureType?: 'direct' | 'second_order';
  sourceType?: MarketSourceType;
  marketIdHex?: string;
  onchainMarketId?: number | null;
  marketPda?: string | null;
  yesMint?: string | null;
  noMint?: string | null;
  creatorAuthority?: string | null;
  resolverTrust?: ResolverTrustSummary | null;
  pythFeedId?: string | null;
  targetPrice?: number | null;
  expiryTs?: string | null;
}

export interface TradeLegQuoteSummary {
  conditionId: string;
  marketIdHex: string;
  marketPda: string;
  onchainMarketId: number | null;
  question: string;
  side: PositionSide;
  direction: 'usdcToYes' | 'usdcToNo' | 'yesToUsdc' | 'noToUsdc';
  collateralUsdc: number;
  estimatedShares: number;
  minSharesOut: number;
  entryPrice: number;
  feeUsdc: number;
  weightBps: number;
  rationale: string;
  sourceType: MarketSourceType;
  creatorAuthority?: string | null;
  resolverTrust?: ResolverTrustSummary | null;
  expiryTs?: string | null;
  needsLiquiditySeed?: boolean;
}

export interface DraftThesisResponse {
  thesis: ThesisRecord;
  causalNarrative: string;
  counterTake: string;
  verdict: CriticVerdict;
  summary: string;
  legs: ThesisLegBlueprint[];
}

export interface PrepareTradeResponse {
  thesisId: string;
  action: TradeAction;
  stance: ThesisStance;
  topic: string;
  serializedTx: string;
  serializedTxs: string[];
  recentBlockhash: string;
  lookupTableAddress: string | null;
  preparedMarketIds: string[];
  legs: ThesisLegBlueprint[];
  quoteSummary: TradeLegQuoteSummary[];
  counterTake: string;
  simulationOk: boolean;
  simulationWarning?: string | null;
  executionMode?: 'deposit_balance';
  availableBalanceUsdc?: number;
}

export interface CriticAuditResult {
  verdict: CriticVerdict;
  summary: string;
  approvedPicks: ScoutMarketPick[];
  rejectedConditionIds: string[];
  counterTake?: string;
}

export type TopicCategory =
  | 'Macro'
  | 'Crypto'
  | 'Tech & AI'
  | 'Politics'
  | 'Geopolitics'
  | 'Business'
  | 'Culture'
  | 'Sports'
  | 'Markets';

export interface PolymarketTopic {
  topic: string;
  category: TopicCategory;
  summary: string;
  marketCount: number;
  volume24hr: number;
  liquidity: number;
  score: number;
  sampleMarkets: string[];
}

export interface TopicsFeedResponse {
  topics: PolymarketTopic[];
  topTopics: PolymarketTopic[];
  updatedAt: string;
  nextRefreshAt: string;
  refreshIntervalMs: number;
  analyzedEventsCount: number;
  analyzedMarketsCount: number;
  source: 'llm+gamma' | 'gamma' | 'fallback';
}

export interface ResolversFeedResponse {
  policyMode: ResolverPolicyMode;
  minTrustScore: number;
  wardenAuthority: string;
  resolvers: ResolverReputationRecord[];
  updatedAt: string;
}

export type StanManagementMode = 'autopilot' | 'self';
export type StanPositionStatus = 'ACTIVE' | 'ROTATED' | 'EXITED';

export interface StanPositionRecord {
  id: string;
  wallet_address: string;
  topic: string;
  market_id_hex: string;
  market_pda: string;
  question: string;
  lp_pda: string;
  lp_shares: number;
  deposited_usdc: number;
  accrued_fee_usdc: number;
  claimed_fee_usdc: number;
  is_seeder: boolean;
  management_mode?: StanManagementMode;
  lp_owner_address?: string | null;
  rotated_from_id?: string | null;
  rotation_count?: number;
  status: StanPositionStatus;
  deposit_tx_sig: string | null;
  claim_tx_sig: string | null;
  exit_tx_sig: string | null;
  exited_usdc: number | null;
  created_at: string;
  updated_at: string;
}

export interface StanRotationRecord {
  id: string;
  wallet_address: string;
  topic: string;
  from_market_pda: string;
  from_question: string;
  to_market_pda: string;
  to_question: string;
  rotated_usdc: number;
  reason: string;
  tx_sig: string | null;
  created_at: string;
}

export interface StanFeeEventRecord {
  id: string;
  market_pda: string;
  market_id_hex: string;
  topic: string | null;
  trade_tx_sig: string;
  trade_action: string;
  swap_volume_usdc: number;
  creator_fee_usdc: number;
  distributed_to_stans_usdc: number;
  stan_count: number;
  created_at: string;
}

export interface StanPoolCandidate {
  marketIdHex: string;
  marketPda: string | null;
  onchainMarketId: number | null;
  conditionId: string;
  question: string;
  sourceType: MarketSourceType;
  yesPrice: number;
  lEff: number;
  poolValueUsdc: number;
  allocatedUsdc: number;
  estimatedNewShares: number;
  estimatedPoolSharePct: number;
  estDailyLvrUsdc: number;
  expiryTs: string;
  needsCreate: boolean;
  creatorAuthority: string | null;
}

export interface StanTopicPreviewResponse {
  topic: string;
  seedFeeUsdc: number;
  existingLivePools: number;
  poolsToCreate: number;
  pools: StanPoolCandidate[];
  totalAllocatedUsdc: number;
  avgEstimatedPoolSharePct: number;
  totalDailyLvrUsdc: number;
}

export interface PrepareStanDepositResponse {
  topic: string;
  userAddress: string;
  managementMode: StanManagementMode;
  vaultAddress: string | null;
  amountUsd: number;
  seedFeeUsdc: number;
  serializedTx: string;
  serializedTxs: string[];
  recentBlockhash: string;
  lookupTableAddress: string | null;
  pools: StanPoolCandidate[];
  simulationOk: boolean;
  simulationWarning: string | null;
}

export interface PrepareStanExitResponse {
  topic: string;
  userAddress: string;
  managementMode: StanManagementMode;
  requiresUserSignature: boolean;
  positionIds: string[];
  estimatedUsdcOut: number;
  minUsdcOut: number;
  accruedFeeUsdc: number;
  serializedTx: string | null;
  serializedTxs: string[];
  recentBlockhash: string | null;
  lookupTableAddress: string | null;
  simulationOk: boolean;
  simulationWarning: string | null;
}

export interface PrepareStanClaimResponse {
  topic: string;
  userAddress: string;
  positionIds: string[];
  claimableFeeUsdc: number;
  hasResidualsTx: boolean;
  serializedTx: string | null;
  recentBlockhash: string | null;
  simulationOk: boolean;
  simulationWarning: string | null;
}

export interface StanLeaderboardEntry {
  walletAddress: string;
  topic: string;
  depositedUsdc: number;
  poolSharePct: number;
  accruedFeeUsdc: number;
  claimedFeeUsdc: number;
  poolCount: number;
  isSeeder: boolean;
}

export interface StanTopicSummary {
  topic: string;
  stanCount: number;
  totalDepositedUsdc: number;
  totalFeesUsdc: number;
  poolCount: number;
  leaderboard: StanLeaderboardEntry[];
}

export type SolWalletTxType =
  | 'deposit'
  | 'bet_debit'
  | 'bet_refund'
  | 'winnings_credit'
  | 'withdrawal';

export type SolWalletTxStatus =
  | 'pending'
  | 'swapping'
  | 'confirming'
  | 'completed'
  | 'failed'
  | 'refunded';

export interface SolWalletAccountRecord {
  user_address: string;
  available_usdc_raw: number | string;
  locked_usdc_raw: number | string;
  min_bet_usd: number | null;
  max_bet_usd: number | null;
  created_at: string;
  updated_at: string;
}

export interface SolWalletTransactionRecord {
  id: string;
  user_address: string;
  type: SolWalletTxType;
  token_address: string | null;
  token_symbol: string | null;
  token_amount_raw: string | null;
  usdc_amount_raw: number | string;
  usd_amount: number;
  onchain_deposit_id: string | null;
  tx_hash: string | null;
  swap_tx_hash: string | null;
  credit_tx_hash: string | null;
  reference_id: string | null;
  status: SolWalletTxStatus;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface WalletAccountSummary {
  userAddress: string;
  availableUsdc: number;
  lockedUsdc: number;
  availableUsdcRaw: string;
  lockedUsdcRaw: string;
}

export interface WalletAccountOverviewResponse {
  account: WalletAccountSummary;
  vaultAddress: string | null;
  transactions: SolWalletTransactionRecord[];
}

export interface PrepareDepositResponse {
  userAddress: string;
  vaultAddress: string;
  amountUsd: number;
  serializedTx: string;
  recentBlockhash: string;
  simulationOk: boolean;
  simulationWarning: string | null;
}

export interface ExecuteTradeResponse {
  ok: boolean;
  thesis: ThesisRecord;
  positions: PositionRecord[];
  signatures: string[];
  primarySignature: string;
  partialRefundUsdc?: number;
  account: WalletAccountSummary;
}
