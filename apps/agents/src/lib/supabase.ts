import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  PROTOCOL_MIN_BET_USD,
  type AgentEventType,
  type AgentLogRecord,
  type AgentRole,
  type PositionRecord,
  type PositionSide,
  type PositionStatus,
  type ThesisRecord,
  type ThesisStance,
  type ThesisStatus,
  type WalletAccountRecord,
  type WalletTransactionRecord,
  type WalletTxStatus,
  type WalletTxType,
  type X402ReceiptRecord,
} from '@doomorbloom/shared';

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  cachedClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedClient;
}

export async function getThesisByOnchainId(onchainThesisId: string): Promise<ThesisRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('theses')
    .select('*')
    .eq('onchain_thesis_id', onchainThesisId.toLowerCase())
    .maybeSingle();

  if (error) throw new Error(`Supabase getThesisByOnchainId error: ${error.message}`);
  return (data as ThesisRecord | null) ?? null;
}

export async function getThesisById(id: string): Promise<ThesisRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('theses').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`Supabase getThesisById error: ${error.message}`);
  return (data as ThesisRecord | null) ?? null;
}

export interface UpsertThesisInput {
  onchain_thesis_id: string;
  user_address: string;
  topic: string;
  stance: ThesisStance;
  deposit_token?: string | null;
  deposit_amount_raw?: string | null;
  deposit_tx_hash?: string | null;
  amount_usd?: number | null;
  stake_usdc_raw?: string | null;
  funding_source?: 'wallet_balance' | 'legacy_deposit';
  status?: ThesisStatus;
}

export async function upsertThesis(input: UpsertThesisInput): Promise<ThesisRecord> {
  const sb = getSupabaseClient();
  const payload = {
    onchain_thesis_id: input.onchain_thesis_id.toLowerCase(),
    user_address: input.user_address.toLowerCase(),
    topic: input.topic,
    stance: input.stance,
    deposit_token: input.deposit_token ? input.deposit_token.toLowerCase() : null,
    deposit_amount_raw: input.deposit_amount_raw ?? null,
    deposit_tx_hash: input.deposit_tx_hash ? input.deposit_tx_hash.toLowerCase() : null,
    amount_usd: input.amount_usd ?? null,
    stake_usdc_raw: input.stake_usdc_raw ?? null,
    funding_source: input.funding_source ?? 'wallet_balance',
    status: input.status ?? 'queued',
  };

  const { data, error } = await sb
    .from('theses')
    .upsert(payload, { onConflict: 'onchain_thesis_id' })
    .select('*')
    .single();

  if (error) throw new Error(`Supabase upsertThesis error: ${error.message}`);
  return data as ThesisRecord;
}

export async function updateThesis(
  thesisId: string,
  patch: Partial<Pick<ThesisRecord, 'status' | 'swap_tx_hash' | 'position_tx_hash'>>,
): Promise<void> {
  const sb = getSupabaseClient();
  const { error } = await sb.from('theses').update(patch).eq('id', thesisId);
  if (error) throw new Error(`Supabase updateThesis error: ${error.message}`);
}

export interface InsertPositionInput {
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
  status?: PositionStatus;
}

export async function insertPositions(rows: InsertPositionInput[]): Promise<PositionRecord[]> {
  if (rows.length === 0) return [];
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('positions').insert(rows).select('*');
  if (error) throw new Error(`Supabase insertPositions error: ${error.message}`);
  return (data ?? []) as PositionRecord[];
}

export async function getPositionById(id: string): Promise<PositionRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('positions').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`Supabase getPositionById error: ${error.message}`);
  return (data as PositionRecord | null) ?? null;
}

export async function getPositionsByThesisId(thesisId: string): Promise<PositionRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('positions').select('*').eq('thesis_id', thesisId);
  if (error) throw new Error(`Supabase getPositionsByThesisId error: ${error.message}`);
  return (data ?? []) as PositionRecord[];
}

export async function getOpenPositions(): Promise<PositionRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('positions').select('*').eq('status', 'OPEN');
  if (error) throw new Error(`Supabase getOpenPositions error: ${error.message}`);
  return (data ?? []) as PositionRecord[];
}

export async function updatePositionPrice(positionId: string, currentPrice: number): Promise<void> {
  const sb = getSupabaseClient();
  const { error } = await sb
    .from('positions')
    .update({ current_price: currentPrice, updated_at: new Date().toISOString() })
    .eq('id', positionId);
  if (error) throw new Error(`Supabase updatePositionPrice error: ${error.message}`);
}

export async function markPositionSettled(params: {
  positionId: string;
  status: 'WON' | 'LOST' | 'CLOSED';
  payoutUsdc: number;
  settlementTxHash: string;
  currentPrice: number;
}): Promise<PositionRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('positions')
    .update({
      status: params.status,
      payout_usdc: params.payoutUsdc,
      settlement_tx_hash: params.settlementTxHash.toLowerCase(),
      current_price: params.currentPrice,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.positionId)
    .select('*')
    .single();

  if (error) throw new Error(`Supabase markPositionSettled error: ${error.message}`);
  return data as PositionRecord;
}

export interface AppendAgentLogInput {
  thesisId?: string | null;
  agentRole: AgentRole;
  eventType: AgentEventType;
  message: string;
  txHash?: string | null;
  metadata?: Record<string, unknown>;
}

export async function appendAgentLog(input: AppendAgentLogInput): Promise<AgentLogRecord | null> {
  const prefix = `[${input.agentRole}:${input.eventType}]`;
  console.log(prefix, input.message, input.txHash ?? '');

  try {
    const sb = getSupabaseClient();
    const { data, error } = await sb
      .from('agent_logs')
      .insert({
        thesis_id: input.thesisId ?? null,
        agent_role: input.agentRole,
        event_type: input.eventType,
        message: input.message,
        tx_hash: input.txHash ? input.txHash.toLowerCase() : null,
        metadata: input.metadata ?? {},
      })
      .select('*')
      .single();

    if (error) {
      console.error('Supabase appendAgentLog warning:', error.message);
      return null;
    }
    return data as AgentLogRecord;
  } catch (err) {
    console.error('Supabase appendAgentLog exception:', err);
    return null;
  }
}

export async function getRecentAgentLogs(limit = 20): Promise<AgentLogRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('agent_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Supabase getRecentAgentLogs error: ${error.message}`);
  return (data ?? []) as AgentLogRecord[];
}

export async function getThesisSwapTxHash(thesisId: string): Promise<string | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('agent_logs')
    .select('tx_hash')
    .eq('thesis_id', thesisId)
    .eq('event_type', 'uniswap_swap')
    .not('tx_hash', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return (data as { tx_hash?: string | null } | null)?.tx_hash ?? null;
}

export class X402ReceiptConflictError extends Error {
  constructor(txHash: string) {
    super(`x402 payment txHash already redeemed: ${txHash}`);
    this.name = 'X402ReceiptConflictError';
  }
}

export async function getX402ReceiptByTxHash(txHash: string): Promise<X402ReceiptRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('x402_receipts')
    .select('*')
    .eq('tx_hash', txHash.toLowerCase())
    .maybeSingle();
  if (error) throw new Error(`Supabase getX402ReceiptByTxHash error: ${error.message}`);
  return (data as X402ReceiptRecord | null) ?? null;
}

export interface InsertX402ReceiptInput {
  tx_hash: string;
  payer_address: string;
  amount_raw: string;
  topic: string;
  stance: ThesisStance;
}

export async function insertX402Receipt(
  input: InsertX402ReceiptInput,
): Promise<X402ReceiptRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('x402_receipts')
    .insert({
      tx_hash: input.tx_hash.toLowerCase(),
      payer_address: input.payer_address.toLowerCase(),
      amount_raw: input.amount_raw,
      topic: input.topic,
      stance: input.stance,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new X402ReceiptConflictError(input.tx_hash);
    }
    throw new Error(`Supabase insertX402Receipt error: ${error.message}`);
  }
  return data as X402ReceiptRecord;
}

function normalizeWalletAccount(row: WalletAccountRecord): WalletAccountRecord {
  return {
    ...row,
    available_usdc_raw: Number(row.available_usdc_raw ?? 0),
    locked_usdc_raw: Number(row.locked_usdc_raw ?? 0),
    min_bet_usd: row.min_bet_usd !== null && row.min_bet_usd !== undefined ? Number(row.min_bet_usd) : null,
    max_bet_usd: row.max_bet_usd !== null && row.max_bet_usd !== undefined ? Number(row.max_bet_usd) : null,
  };
}

function normalizeWalletTx(row: WalletTransactionRecord): WalletTransactionRecord {
  return {
    ...row,
    usdc_amount_raw: Number(row.usdc_amount_raw ?? 0),
    usd_amount: Number(row.usd_amount ?? 0),
  };
}

function mapWalletRpcError(message: string): Error {
  const idx = message.indexOf(':');
  if (idx > 0) {
    const code = message.slice(0, idx);
    if (
      code === 'INVALID_BET_AMOUNT' ||
      code === 'BELOW_PROTOCOL_MIN' ||
      code === 'BELOW_USER_MIN' ||
      code === 'ABOVE_USER_MAX' ||
      code === 'INSUFFICIENT_BALANCE'
    ) {
      return new Error(message.slice(idx + 1));
    }
  }
  return new Error(message);
}

export async function ensureWalletAccount(userAddress: string): Promise<WalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('ensure_wallet_account', {
    p_user: userAddress.toLowerCase(),
  });
  if (error) throw new Error(`Supabase ensureWalletAccount error: ${error.message}`);
  return normalizeWalletAccount(data as WalletAccountRecord);
}

export async function getWalletAccount(userAddress: string): Promise<WalletAccountRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('wallet_accounts')
    .select('*')
    .eq('user_address', userAddress.toLowerCase())
    .maybeSingle();
  if (error) throw new Error(`Supabase getWalletAccount error: ${error.message}`);
  return data ? normalizeWalletAccount(data as WalletAccountRecord) : null;
}

export async function updateWalletLimits(params: {
  userAddress: string;
  minBetUsd: number | null;
  maxBetUsd: number | null;
}): Promise<WalletAccountRecord> {
  const sb = getSupabaseClient();
  await ensureWalletAccount(params.userAddress);
  const { data, error } = await sb
    .from('wallet_accounts')
    .update({
      min_bet_usd: params.minBetUsd,
      max_bet_usd: params.maxBetUsd,
      updated_at: new Date().toISOString(),
    })
    .eq('user_address', params.userAddress.toLowerCase())
    .select('*')
    .single();
  if (error) throw new Error(`Supabase updateWalletLimits error: ${error.message}`);
  return normalizeWalletAccount(data as WalletAccountRecord);
}

export async function lockWalletBalanceForBet(params: {
  userAddress: string;
  amountRaw: bigint;
  protocolMinUsd?: number;
}): Promise<WalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('lock_wallet_balance_for_bet', {
    p_user: params.userAddress.toLowerCase(),
    p_amount_raw: Number(params.amountRaw),
    p_protocol_min_usd: params.protocolMinUsd ?? PROTOCOL_MIN_BET_USD,
  });
  if (error) throw mapWalletRpcError(error.message);
  return normalizeWalletAccount(data as WalletAccountRecord);
}

export async function finalizeBetDebit(params: {
  userAddress: string;
  amountRaw: bigint;
}): Promise<WalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('finalize_bet_debit', {
    p_user: params.userAddress.toLowerCase(),
    p_amount_raw: Number(params.amountRaw),
  });
  if (error) throw new Error(`Supabase finalizeBetDebit error: ${error.message}`);
  return normalizeWalletAccount(data as WalletAccountRecord);
}

export async function refundLockedBet(params: {
  userAddress: string;
  amountRaw: bigint;
}): Promise<WalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('refund_locked_bet', {
    p_user: params.userAddress.toLowerCase(),
    p_amount_raw: Number(params.amountRaw),
  });
  if (error) throw new Error(`Supabase refundLockedBet error: ${error.message}`);
  return normalizeWalletAccount(data as WalletAccountRecord);
}

export async function creditWalletBalance(params: {
  userAddress: string;
  amountRaw: bigint;
}): Promise<WalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('credit_wallet_balance', {
    p_user: params.userAddress.toLowerCase(),
    p_amount_raw: Number(params.amountRaw),
  });
  if (error) throw new Error(`Supabase creditWalletBalance error: ${error.message}`);
  return normalizeWalletAccount(data as WalletAccountRecord);
}

export async function debitWalletWithdrawal(params: {
  userAddress: string;
  amountRaw: bigint;
}): Promise<WalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('debit_wallet_withdrawal', {
    p_user: params.userAddress.toLowerCase(),
    p_amount_raw: Number(params.amountRaw),
  });
  if (error) throw new Error(`Supabase debitWalletWithdrawal error: ${error.message}`);
  return normalizeWalletAccount(data as WalletAccountRecord);
}

export async function syncWalletAvailableFromChain(params: {
  userAddress: string;
  onchainBalanceRaw: bigint;
}): Promise<WalletAccountRecord> {
  const sb = getSupabaseClient();
  const account = await ensureWalletAccount(params.userAddress);
  const targetAvailable = Math.max(0, Number(params.onchainBalanceRaw) - account.locked_usdc_raw);
  if (targetAvailable === account.available_usdc_raw) return account;

  const { data, error } = await sb
    .from('wallet_accounts')
    .update({
      available_usdc_raw: targetAvailable,
      updated_at: new Date().toISOString(),
    })
    .eq('user_address', params.userAddress.toLowerCase())
    .select('*')
    .single();
  if (error) throw new Error(`Supabase syncWalletAvailableFromChain error: ${error.message}`);
  return normalizeWalletAccount(data as WalletAccountRecord);
}

export async function getWalletTransactions(
  userAddress: string,
  limit = 40,
): Promise<WalletTransactionRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('wallet_transactions')
    .select('*')
    .eq('user_address', userAddress.toLowerCase())
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Supabase getWalletTransactions error: ${error.message}`);
  return ((data ?? []) as WalletTransactionRecord[]).map(normalizeWalletTx);
}

export async function getWalletTxByDepositId(
  onchainDepositId: string,
): Promise<WalletTransactionRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('wallet_transactions')
    .select('*')
    .eq('onchain_deposit_id', onchainDepositId.toLowerCase())
    .maybeSingle();
  if (error) throw new Error(`Supabase getWalletTxByDepositId error: ${error.message}`);
  return data ? normalizeWalletTx(data as WalletTransactionRecord) : null;
}

export async function getWalletTxByHashAndType(
  txHash: string,
  type: WalletTxType,
): Promise<WalletTransactionRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('wallet_transactions')
    .select('*')
    .eq('tx_hash', txHash.toLowerCase())
    .eq('type', type)
    .maybeSingle();
  if (error) throw new Error(`Supabase getWalletTxByHashAndType error: ${error.message}`);
  return data ? normalizeWalletTx(data as WalletTransactionRecord) : null;
}

export interface InsertWalletTxInput {
  user_address: string;
  type: WalletTxType;
  token_address?: string | null;
  token_symbol?: string | null;
  token_amount_raw?: string | null;
  usdc_amount_raw: number;
  usd_amount: number;
  onchain_deposit_id?: string | null;
  tx_hash?: string | null;
  swap_tx_hash?: string | null;
  credit_tx_hash?: string | null;
  reference_id?: string | null;
  status: WalletTxStatus;
  metadata?: Record<string, unknown>;
}

export async function insertWalletTransaction(
  input: InsertWalletTxInput,
): Promise<WalletTransactionRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('wallet_transactions')
    .insert({
      user_address: input.user_address.toLowerCase(),
      type: input.type,
      token_address: input.token_address ? input.token_address.toLowerCase() : null,
      token_symbol: input.token_symbol ?? null,
      token_amount_raw: input.token_amount_raw ?? null,
      usdc_amount_raw: input.usdc_amount_raw,
      usd_amount: input.usd_amount,
      onchain_deposit_id: input.onchain_deposit_id ? input.onchain_deposit_id.toLowerCase() : null,
      tx_hash: input.tx_hash ? input.tx_hash.toLowerCase() : null,
      swap_tx_hash: input.swap_tx_hash ? input.swap_tx_hash.toLowerCase() : null,
      credit_tx_hash: input.credit_tx_hash ? input.credit_tx_hash.toLowerCase() : null,
      reference_id: input.reference_id ?? null,
      status: input.status,
      metadata: input.metadata ?? {},
    })
    .select('*')
    .single();
  if (error) throw new Error(`Supabase insertWalletTransaction error: ${error.message}`);
  return normalizeWalletTx(data as WalletTransactionRecord);
}

export async function updateWalletTransaction(
  id: string,
  patch: Partial<{
    usdc_amount_raw: number;
    usd_amount: number;
    swap_tx_hash: string | null;
    credit_tx_hash: string | null;
    tx_hash: string | null;
    reference_id: string | null;
    status: WalletTxStatus;
    metadata: Record<string, unknown>;
  }>,
): Promise<WalletTransactionRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('wallet_transactions')
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(`Supabase updateWalletTransaction error: ${error.message}`);
  return normalizeWalletTx(data as WalletTransactionRecord);
}
