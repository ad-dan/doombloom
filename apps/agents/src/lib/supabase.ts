import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AgentEventType,
  AgentLogRecord,
  AgentRole,
  PositionRecord,
  PositionSide,
  PositionStatus,
  ThesisRecord,
  ThesisStance,
  ThesisStatus,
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
  deposit_token: string;
  deposit_amount_raw: string;
  deposit_tx_hash: string;
  status?: ThesisStatus;
}

export async function upsertThesis(input: UpsertThesisInput): Promise<ThesisRecord> {
  const sb = getSupabaseClient();
  const payload = {
    onchain_thesis_id: input.onchain_thesis_id.toLowerCase(),
    user_address: input.user_address.toLowerCase(),
    topic: input.topic,
    stance: input.stance,
    deposit_token: input.deposit_token.toLowerCase(),
    deposit_amount_raw: input.deposit_amount_raw,
    deposit_tx_hash: input.deposit_tx_hash.toLowerCase(),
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
  status: 'WON' | 'LOST';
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
