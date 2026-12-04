import type { AgentRole } from './ens.js';

export type ThesisStance = 'doom' | 'bloom';
export type ThesisStatus = 'queued' | 'analyzing' | 'swapping' | 'active' | 'settled' | 'failed';
export type PositionSide = 'YES' | 'NO';
export type PositionStatus = 'OPEN' | 'WON' | 'LOST' | 'CLOSED';

export type AgentEventType =
  | 'gamma_scan'
  | 'llm_mapping'
  | 'critic_audit'
  | 'uniswap_swap'
  | 'bloxchain_allowed'
  | 'bloxchain_rejected'
  | 'settlement'
  | 'x402_paid'
  | 'wallet_deposit'
  | 'wallet_withdrawal';

export type CriticVerdict = 'APPROVED' | 'ADJUSTED' | 'REJECTED';

export type WalletTxType =
  | 'deposit'
  | 'bet_debit'
  | 'bet_refund'
  | 'winnings_credit'
  | 'withdrawal';

export type WalletTxStatus =
  | 'pending'
  | 'swapping'
  | 'confirming'
  | 'completed'
  | 'failed'
  | 'refunded';

export type SupportedDepositAssetSymbol = 'ETH' | 'WETH' | 'USDC' | string;

export interface SupportedCryptoAsset {
  symbol: SupportedDepositAssetSymbol;
  name: string;
  address: `0x${string}`;
  isNative?: boolean;
  decimals: number;
  supportsPermit?: boolean;
  swapToUsdc: boolean;
}

export interface WalletAccountRecord {
  user_address: string;
  available_usdc_raw: number;
  locked_usdc_raw: number;
  min_bet_usd: number | null;
  max_bet_usd: number | null;
  created_at: string;
  updated_at: string;
}

export interface WalletTransactionRecord {
  id: string;
  user_address: string;
  type: WalletTxType;
  token_address: string | null;
  token_symbol: string | null;
  token_amount_raw: string | null;
  usdc_amount_raw: number;
  usd_amount: number;
  onchain_deposit_id: string | null;
  tx_hash: string | null;
  swap_tx_hash: string | null;
  credit_tx_hash: string | null;
  reference_id: string | null;
  status: WalletTxStatus;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface WalletSummaryResponse {
  account: WalletAccountRecord;
  onchainBalanceUsdcRaw: string;
  availableUsd: number;
  lockedUsd: number;
  withdrawableUsd: number;
  protocolMinBetUsd: number;
  supportedAssets: SupportedCryptoAsset[];
  transactions: WalletTransactionRecord[];
}

export interface ThesisRecord {
  id: string;
  onchain_thesis_id: string;
  user_address: string;
  topic: string;
  stance: ThesisStance;
  deposit_token: string | null;
  deposit_amount_raw: string | null;
  deposit_tx_hash: string | null;
  amount_usd?: number | null;
  stake_usdc_raw?: string | null;
  funding_source?: 'wallet_balance' | 'legacy_deposit';
  swap_tx_hash: string | null;
  position_tx_hash: string | null;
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
}

export interface CriticAuditResult {
  verdict: CriticVerdict;
  summary: string;
  approvedPicks: ScoutMarketPick[];
  rejectedConditionIds: string[];
}

export interface X402Challenge {
  scheme: 'exact';
  network: 'eip155:11155111';
  asset: string;
  payTo: string;
  maxAmountRequired: string;
  resource: string;
  description: string;
}

export interface X402PaymentHeader {
  txHash: `0x${string}`;
  chainId: number;
  payer: `0x${string}`;
}

export interface X402ReceiptRecord {
  tx_hash: string;
  payer_address: string;
  amount_raw: string;
  topic: string;
  stance: ThesisStance;
  created_at: string;
}

export interface X402ThesisResponse {
  ok: true;
  topic: string;
  stance: ThesisStance;
  agent: {
    scout: string;
    critic: string;
  };
  payment: {
    txHash: `0x${string}`;
    payer: `0x${string}`;
    payTo: `0x${string}`;
    asset: `0x${string}`;
    amountRaw: string;
    amountUsdc: string;
    network: 'eip155:11155111';
  };
  audit: CriticAuditResult;
  markets: ScoutMarketPick[];
  candidateCount: number;
  usedFallbackMarkets: boolean;
  usedFallbackLlm: boolean;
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
