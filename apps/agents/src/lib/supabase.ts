import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AgentEventType,
  AgentLogRecord,
  AgentRole,
  MarketStatus,
  PositionRecord,
  PositionSide,
  PositionStatus,
  ResolverReputationRecord,
  SolMarketRecord,
  ThesisEntryMode,
  ThesisLegBlueprint,
  ThesisRecord,
  ThesisStance,
  ThesisStatus,
  TradeAction,
} from '@doomorbloom/shared';

let cachedClient: SupabaseClient | null = null;

function cleanId(value: string): string {
  return value.trim();
}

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
    .from('sol_theses')
    .select('*')
    .eq('onchain_thesis_id', cleanId(onchainThesisId))
    .maybeSingle();

  if (error) throw new Error(`Supabase getThesisByOnchainId error: ${error.message}`);
  return (data as ThesisRecord | null) ?? null;
}

export async function getThesisById(id: string): Promise<ThesisRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('sol_theses').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`Supabase getThesisById error: ${error.message}`);
  return (data as ThesisRecord | null) ?? null;
}

export interface UpsertThesisInput {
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
  amount_usd?: number | null;
  stake_usdc_raw?: string | null;
  trade_tx_sig?: string | null;
  status?: ThesisStatus;
}

export async function upsertThesis(input: UpsertThesisInput): Promise<ThesisRecord> {
  const sb = getSupabaseClient();
  const payload = {
    onchain_thesis_id: cleanId(input.onchain_thesis_id),
    user_address: cleanId(input.user_address),
    topic: input.topic,
    stance: input.stance,
    entry_mode: input.entry_mode ?? 'quick',
    raw_text: input.raw_text ?? null,
    is_public: input.is_public ?? true,
    parent_thesis_id: input.parent_thesis_id ?? null,
    trade_action: input.trade_action ?? 'ORIGINAL',
    counter_take: input.counter_take ?? null,
    legs_blueprint: input.legs_blueprint ?? null,
    amount_usd: input.amount_usd ?? null,
    stake_usdc_raw: input.stake_usdc_raw ?? null,
    funding_source: 'phantom_direct',
    trade_tx_sig: input.trade_tx_sig ?? null,
    status: input.status ?? 'open',
  };

  const { data, error } = await sb
    .from('sol_theses')
    .upsert(payload, { onConflict: 'onchain_thesis_id' })
    .select('*')
    .single();

  if (error) throw new Error(`Supabase upsertThesis error: ${error.message}`);
  return data as ThesisRecord;
}

export async function updateThesis(
  thesisId: string,
  patch: Partial<Pick<ThesisRecord, 'status' | 'trade_tx_sig' | 'counter_take' | 'legs_blueprint'>>,
): Promise<void> {
  const sb = getSupabaseClient();
  const { error } = await sb.from('sol_theses').update(patch).eq('id', thesisId);
  if (error) throw new Error(`Supabase updateThesis error: ${error.message}`);
}

export interface InsertPositionInput {
  thesis_id: string;
  onchain_position_id?: number | null;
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
  market_id_hex?: string | null;
  market_pda?: string | null;
  position_pda?: string | null;
  user_address?: string | null;
  source_type?: string | null;
  trade_tx_sig?: string | null;
}

export async function insertPositions(rows: InsertPositionInput[]): Promise<PositionRecord[]> {
  if (rows.length === 0) return [];
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('sol_positions').insert(rows).select('*');
  if (error) throw new Error(`Supabase insertPositions error: ${error.message}`);
  return (data ?? []) as PositionRecord[];
}

export async function getPositionById(id: string): Promise<PositionRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('sol_positions').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`Supabase getPositionById error: ${error.message}`);
  return (data as PositionRecord | null) ?? null;
}

export async function getPositionsByThesisId(thesisId: string): Promise<PositionRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('sol_positions').select('*').eq('thesis_id', thesisId);
  if (error) throw new Error(`Supabase getPositionsByThesisId error: ${error.message}`);
  return (data ?? []) as PositionRecord[];
}

export async function getOpenPositions(): Promise<PositionRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.from('sol_positions').select('*').eq('status', 'OPEN');
  if (error) throw new Error(`Supabase getOpenPositions error: ${error.message}`);
  return (data ?? []) as PositionRecord[];
}

export async function updatePositionPrice(positionId: string, currentPrice: number): Promise<void> {
  const sb = getSupabaseClient();
  const { error } = await sb
    .from('sol_positions')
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
    .from('sol_positions')
    .update({
      status: params.status,
      payout_usdc: params.payoutUsdc,
      settlement_tx_hash: cleanId(params.settlementTxHash),
      claim_tx_sig: cleanId(params.settlementTxHash),
      current_price: params.currentPrice,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.positionId)
    .select('*')
    .single();

  if (error) throw new Error(`Supabase markPositionSettled error: ${error.message}`);
  return data as PositionRecord;
}

export async function getMarketByHexId(marketIdHex: string): Promise<SolMarketRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_markets')
    .select('*')
    .eq('market_id_hex', cleanId(marketIdHex))
    .maybeSingle();
  if (error) throw new Error(`Supabase getMarketByHexId error: ${error.message}`);
  return (data as SolMarketRecord | null) ?? null;
}

export async function upsertSolMarket(
  input: Omit<SolMarketRecord, 'id' | 'created_at' | 'updated_at'>,
): Promise<SolMarketRecord> {
  const sb = getSupabaseClient();
  const payload = {
    ...input,
    updated_at: new Date().toISOString(),
  };
  let { data, error } = await sb
    .from('sol_markets')
    .upsert(payload, { onConflict: 'market_id_hex' })
    .select('*')
    .single();
  if (error && error.message.includes('creator_authority')) {
    const { creator_authority: _ignored, ...legacyPayload } = payload;
    ({ data, error } = await sb
      .from('sol_markets')
      .upsert(legacyPayload, { onConflict: 'market_id_hex' })
      .select('*')
      .single());
  }
  if (error) throw new Error(`Supabase upsertSolMarket error: ${error.message}`);
  return data as SolMarketRecord;
}

let warnedMissingReputationTable = false;

function isMissingReputationTableError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('sol_resolver_reputation') &&
    (lower.includes('does not exist') ||
      lower.includes('schema cache') ||
      lower.includes('pgrst205') ||
      lower.includes('42p01'))
  );
}

export async function upsertResolverReputations(
  rows: ResolverReputationRecord[],
): Promise<void> {
  if (rows.length === 0) return;
  const sb = getSupabaseClient();
  const nowIso = new Date().toISOString();
  const payload = rows.map((r) => ({
    ...r,
    updated_at: nowIso,
  }));

  for (let i = 0; i < payload.length; i += 200) {
    const chunk = payload.slice(i, i + 200);
    const { error } = await sb
      .from('sol_resolver_reputation')
      .upsert(chunk, { onConflict: 'authority_pubkey' });
    if (error) {
      if (isMissingReputationTableError(error.message)) {
        if (!warnedMissingReputationTable) {
          warnedMissingReputationTable = true;
          console.warn(
            'Supabase table sol_resolver_reputation missing (run 20261207_resolver_reputation.sql); using in-memory resolver reputation.',
          );
        }
        return;
      }
      throw new Error(`Supabase upsertResolverReputations error: ${error.message}`);
    }
  }
}

export async function getResolverReputations(
  limit = 200,
): Promise<ResolverReputationRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_resolver_reputation')
    .select('*')
    .order('trust_score', { ascending: false })
    .order('resolved_markets', { ascending: false })
    .limit(limit);
  if (error) {
    if (isMissingReputationTableError(error.message)) {
      return [];
    }
    throw new Error(`Supabase getResolverReputations error: ${error.message}`);
  }
  return (data ?? []) as ResolverReputationRecord[];
}

export async function updateSolMarketStatus(
  marketIdHex: string,
  status: MarketStatus,
): Promise<void> {
  const sb = getSupabaseClient();
  const { error } = await sb
    .from('sol_markets')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('market_id_hex', cleanId(marketIdHex));
  if (error) throw new Error(`Supabase updateSolMarketStatus error: ${error.message}`);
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
      .from('sol_agent_logs')
      .insert({
        thesis_id: input.thesisId ?? null,
        agent_role: input.agentRole,
        event_type: input.eventType,
        message: input.message,
        tx_hash: input.txHash ? cleanId(input.txHash) : null,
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
    .from('sol_agent_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Supabase getRecentAgentLogs error: ${error.message}`);
  return (data ?? []) as AgentLogRecord[];
}
