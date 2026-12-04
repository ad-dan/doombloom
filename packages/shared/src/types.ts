import type { AgentRole } from './ens.js';

export type ThesisStance = 'doom' | 'bloom';
export type ThesisStatus = 'queued' | 'analyzing' | 'swapping' | 'active' | 'settled' | 'failed';
export type PositionSide = 'YES' | 'NO';
export type PositionStatus = 'OPEN' | 'WON' | 'LOST';

export type AgentEventType =
  | 'gamma_scan'
  | 'llm_mapping'
  | 'critic_audit'
  | 'uniswap_swap'
  | 'bloxchain_allowed'
  | 'bloxchain_rejected'
  | 'settlement'
  | 'x402_paid';

export type CriticVerdict = 'APPROVED' | 'ADJUSTED' | 'REJECTED';

export interface ThesisRecord {
  id: string;
  onchain_thesis_id: string;
  user_address: string;
  topic: string;
  stance: ThesisStance;
  deposit_token: string;
  deposit_amount_raw: string;
  deposit_tx_hash: string;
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
