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
  SolWalletAccountRecord,
  SolWalletTransactionRecord,
  SolWalletTxStatus,
  SolWalletTxType,
  StanFeeEventRecord,
  StanManagementMode,
  StanPositionRecord,
  StanRotationRecord,
  ThesisEntryMode,
  ThesisLegBlueprint,
  ThesisRecord,
  ThesisStance,
  ThesisStatus,
  TradeAction,
  WalletAccountSummary,
} from '@doomorbloom/shared';
import { HttpError } from './auth.js';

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
  funding_source?: string | null;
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
    funding_source: input.funding_source ?? 'deposit_balance',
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
  patch: Partial<
    Pick<ThesisRecord, 'status' | 'trade_tx_sig' | 'counter_take' | 'legs_blueprint' | 'is_public'>
  >,
): Promise<void> {
  const sb = getSupabaseClient();
  const { error } = await sb.from('sol_theses').update(patch).eq('id', thesisId);
  if (error) throw new Error(`Supabase updateThesis error: ${error.message}`);
}

export async function getSeededTheses(limit = 100): Promise<ThesisRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_theses')
    .select('*')
    .like('onchain_thesis_id', 'seed:%')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Supabase getSeededTheses error: ${error.message}`);
  return (data ?? []) as ThesisRecord[];
}

export async function retireStaleSeededTheses(params: {
  todayPrefix: string;
  maxAgeMs?: number;
  minLegRunwayMs?: number;
}): Promise<{ retiredCount: number; retiredIds: string[] }> {
  const sb = getSupabaseClient();
  const maxAgeMs = params.maxAgeMs ?? 48 * 3600 * 1000;
  const minLegRunwayMs = params.minLegRunwayMs ?? 12 * 3600 * 1000;

  const { data, error } = await sb
    .from('sol_theses')
    .select('*')
    .like('onchain_thesis_id', 'seed:%')
    .eq('is_public', true)
    .eq('status', 'open')
    .is('trade_tx_sig', null)
    .order('created_at', { ascending: false })
    .limit(150);

  if (error) throw new Error(`Supabase retireStaleSeededTheses fetch error: ${error.message}`);
  const candidates = (data ?? []) as ThesisRecord[];
  if (candidates.length === 0) return { retiredCount: 0, retiredIds: [] };

  const candidateIds = candidates.map((c) => c.id);
  const { data: children, error: childErr } = await sb
    .from('sol_theses')
    .select('parent_thesis_id')
    .in('parent_thesis_id', candidateIds);

  if (childErr) throw new Error(`Supabase retireStaleSeededTheses children error: ${childErr.message}`);
  const parentsWithTrades = new Set(
    (children ?? [])
      .map((r) => (r as { parent_thesis_id?: string | null }).parent_thesis_id)
      .filter((v): v is string => Boolean(v)),
  );

  const now = Date.now();
  const toRetire: string[] = [];

  for (const row of candidates) {
    if (parentsWithTrades.has(row.id)) continue;

    const isFromToday = row.onchain_thesis_id.startsWith(params.todayPrefix);
    const createdMs = Date.parse(row.created_at);
    const expiredByAge = !isFromToday && Number.isFinite(createdMs) && now - createdMs > maxAgeMs;
    const hasExpiredLeg = (row.legs_blueprint ?? []).some((leg) => {
      if (!leg.expiryTs) return false;
      const expMs = Date.parse(leg.expiryTs);
      return Number.isFinite(expMs) && expMs <= now + minLegRunwayMs;
    });

    if (expiredByAge || hasExpiredLeg) {
      toRetire.push(row.id);
    }
  }

  if (toRetire.length === 0) return { retiredCount: 0, retiredIds: [] };

  const { error: updErr } = await sb
    .from('sol_theses')
    .update({ is_public: false })
    .in('id', toRetire);
  if (updErr) throw new Error(`Supabase retireStaleSeededTheses update error: ${updErr.message}`);

  return { retiredCount: toRetire.length, retiredIds: toRetire };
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
  if (error && (error.message.includes('creator_authority') || error.message.includes('topic'))) {
    const { creator_authority: _ignoredAuth, topic: _ignoredTopic, ...legacyPayload } = payload;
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

function isMissingStanTableError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    (lower.includes('sol_stan_positions') ||
      lower.includes('sol_stan_fee_events') ||
      lower.includes('sol_stan_rotations')) &&
    (lower.includes('does not exist') ||
      lower.includes('schema cache') ||
      lower.includes('pgrst205') ||
      lower.includes('42p01'))
  );
}

export async function tagSolMarketTopic(marketPda: string, topic: string): Promise<void> {
  const cleanTopic = topic.trim();
  if (!cleanTopic) return;
  const sb = getSupabaseClient();
  const { error } = await sb
    .from('sol_markets')
    .update({ topic: cleanTopic, updated_at: new Date().toISOString() })
    .eq('market_pda', cleanId(marketPda))
    .is('topic', null);
  if (error && !error.message.toLowerCase().includes('topic')) {
    console.warn('Supabase tagSolMarketTopic warning:', error.message);
  }
}

export async function getSolMarketsByTopic(topic: string): Promise<SolMarketRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_markets')
    .select('*')
    .eq('status', 'OPEN')
    .order('updated_at', { ascending: false })
    .limit(200);
  if (error) throw new Error(`Supabase getSolMarketsByTopic error: ${error.message}`);
  const rows = (data ?? []) as SolMarketRecord[];
  const q = topic.trim().toLowerCase();
  if (!q) return rows;
  const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
  return rows.filter((r) => {
    if (r.topic && r.topic.trim().toLowerCase() === q) return true;
    const hay = `${r.topic ?? ''} ${r.question}`.toLowerCase();
    return hay.includes(q) || (tokens.length > 0 && tokens.every((t) => hay.includes(t)));
  });
}

export async function getActiveStanPositions(opts?: {
  walletAddress?: string;
  topic?: string;
  marketPda?: string;
}): Promise<StanPositionRecord[]> {
  const sb = getSupabaseClient();
  let query = sb
    .from('sol_stan_positions')
    .select('*')
    .eq('status', 'ACTIVE')
    .order('created_at', { ascending: false });

  if (opts?.walletAddress) query = query.eq('wallet_address', cleanId(opts.walletAddress));
  if (opts?.topic) query = query.ilike('topic', opts.topic.trim());
  if (opts?.marketPda) query = query.eq('market_pda', cleanId(opts.marketPda));

  const { data, error } = await query.limit(400);
  if (error) {
    if (isMissingStanTableError(error.message)) return [];
    throw new Error(`Supabase getActiveStanPositions error: ${error.message}`);
  }
  return (data ?? []) as StanPositionRecord[];
}

export async function getStanPositionsByWallet(walletAddress: string): Promise<StanPositionRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_stan_positions')
    .select('*')
    .eq('wallet_address', cleanId(walletAddress))
    .order('updated_at', { ascending: false })
    .limit(200);
  if (error) {
    if (isMissingStanTableError(error.message)) return [];
    throw new Error(`Supabase getStanPositionsByWallet error: ${error.message}`);
  }
  return (data ?? []) as StanPositionRecord[];
}

export async function upsertStanPosition(input: {
  wallet_address: string;
  topic: string;
  market_id_hex: string;
  market_pda: string;
  question: string;
  lp_pda: string;
  lp_shares: number;
  share_mode?: 'absolute' | 'increment';
  added_deposited_usdc: number;
  is_seeder: boolean;
  management_mode?: StanManagementMode;
  lp_owner_address?: string;
  rotated_from_id?: string | null;
  rotation_count?: number;
  carry_accrued_fee_usdc?: number;
  carry_claimed_fee_usdc?: number;
  deposit_tx_sig: string;
}): Promise<StanPositionRecord> {
  const sb = getSupabaseClient();
  const nowIso = new Date().toISOString();
  const mode: StanManagementMode = input.management_mode ?? 'autopilot';

  const { data: existing, error: fetchErr } = await sb
    .from('sol_stan_positions')
    .select('*')
    .eq('wallet_address', cleanId(input.wallet_address))
    .eq('market_pda', cleanId(input.market_pda))
    .eq('status', 'ACTIVE')
    .maybeSingle();

  if (fetchErr) {
    if (isMissingStanTableError(fetchErr.message)) {
      throw new Error('Stan tables missing in Supabase. Run 20261207_stan_topic_lp.sql and 20261207_stan_autorotate.sql first.');
    }
    throw new Error(`Supabase upsertStanPosition fetch error: ${fetchErr.message}`);
  }

  if (existing) {
    const prev = existing as StanPositionRecord;
    const nextShares =
      input.share_mode === 'increment'
        ? Number(prev.lp_shares) + Math.max(0, input.lp_shares)
        : input.lp_shares > 0
          ? input.lp_shares
          : Number(prev.lp_shares);

    const { data, error } = await sb
      .from('sol_stan_positions')
      .update({
        topic: input.topic.trim(),
        lp_pda: cleanId(input.lp_pda),
        lp_shares: nextShares,
        deposited_usdc: Number((Number(prev.deposited_usdc) + input.added_deposited_usdc).toFixed(6)),
        accrued_fee_usdc: Number(
          (Number(prev.accrued_fee_usdc) + (input.carry_accrued_fee_usdc ?? 0)).toFixed(6),
        ),
        claimed_fee_usdc: Number(
          (Number(prev.claimed_fee_usdc) + (input.carry_claimed_fee_usdc ?? 0)).toFixed(6),
        ),
        is_seeder: prev.is_seeder || input.is_seeder,
        management_mode: mode,
        lp_owner_address: input.lp_owner_address ?? prev.lp_owner_address ?? cleanId(input.wallet_address),
        rotation_count: Math.max(prev.rotation_count ?? 0, input.rotation_count ?? 0),
        deposit_tx_sig: cleanId(input.deposit_tx_sig),
        updated_at: nowIso,
      })
      .eq('id', prev.id)
      .select('*')
      .single();
    if (error) throw new Error(`Supabase upsertStanPosition update error: ${error.message}`);
    return data as StanPositionRecord;
  }

  const basePayload = {
    wallet_address: cleanId(input.wallet_address),
    topic: input.topic.trim(),
    market_id_hex: cleanId(input.market_id_hex),
    market_pda: cleanId(input.market_pda),
    question: input.question,
    lp_pda: cleanId(input.lp_pda),
    lp_shares: input.lp_shares,
    deposited_usdc: Number(input.added_deposited_usdc.toFixed(6)),
    accrued_fee_usdc: Number((input.carry_accrued_fee_usdc ?? 0).toFixed(6)),
    claimed_fee_usdc: Number((input.carry_claimed_fee_usdc ?? 0).toFixed(6)),
    is_seeder: input.is_seeder,
    management_mode: mode,
    lp_owner_address: input.lp_owner_address ?? cleanId(input.wallet_address),
    rotated_from_id: input.rotated_from_id ?? null,
    rotation_count: input.rotation_count ?? 0,
    status: 'ACTIVE',
    deposit_tx_sig: cleanId(input.deposit_tx_sig),
    updated_at: nowIso,
  };

  let { data, error } = await sb
    .from('sol_stan_positions')
    .insert(basePayload)
    .select('*')
    .single();
  if (error && error.message.includes('management_mode')) {
    const {
      management_mode: _m,
      lp_owner_address: _o,
      rotated_from_id: _r,
      rotation_count: _c,
      ...legacyPayload
    } = basePayload;
    ({ data, error } = await sb
      .from('sol_stan_positions')
      .insert(legacyPayload)
      .select('*')
      .single());
  }
  if (error) throw new Error(`Supabase upsertStanPosition insert error: ${error.message}`);
  return data as StanPositionRecord;
}

export async function markStanPositionRotatedOut(params: {
  positionId: string;
  txSig: string;
  rotatedUsdc: number;
}): Promise<void> {
  const sb = getSupabaseClient();
  const { error } = await sb
    .from('sol_stan_positions')
    .update({
      status: 'ROTATED',
      lp_shares: 0,
      accrued_fee_usdc: 0,
      claimed_fee_usdc: 0,
      exit_tx_sig: cleanId(params.txSig),
      exited_usdc: Number(params.rotatedUsdc.toFixed(6)),
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.positionId);
  if (error) throw new Error(`Supabase markStanPositionRotatedOut error: ${error.message}`);
}

export async function insertStanRotation(input: {
  wallet_address: string;
  topic: string;
  from_market_pda: string;
  from_question: string;
  to_market_pda: string;
  to_question: string;
  rotated_usdc: number;
  reason: string;
  tx_sig: string | null;
}): Promise<StanRotationRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_stan_rotations')
    .insert({
      wallet_address: cleanId(input.wallet_address),
      topic: input.topic.trim(),
      from_market_pda: cleanId(input.from_market_pda),
      from_question: input.from_question,
      to_market_pda: cleanId(input.to_market_pda),
      to_question: input.to_question,
      rotated_usdc: Number(input.rotated_usdc.toFixed(6)),
      reason: input.reason,
      tx_sig: input.tx_sig ? cleanId(input.tx_sig) : null,
    })
    .select('*')
    .single();
  if (error) {
    if (isMissingStanTableError(error.message)) return null;
    console.warn('Supabase insertStanRotation warning:', error.message);
    return null;
  }
  return data as StanRotationRecord;
}

export async function getRecentStanRotations(limit = 30): Promise<StanRotationRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_stan_rotations')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    if (isMissingStanTableError(error.message)) return [];
    throw new Error(`Supabase getRecentStanRotations error: ${error.message}`);
  }
  return (data ?? []) as StanRotationRecord[];
}

export async function recordStanFeeDistribution(params: {
  marketPda: string;
  marketIdHex: string;
  topic?: string | null;
  tradeTxSig: string;
  tradeAction: string;
  swapVolumeUsdc: number;
  creatorFeeUsdc: number;
}): Promise<{ distributedUsdc: number; stanCount: number }> {
  if (params.creatorFeeUsdc <= 0) return { distributedUsdc: 0, stanCount: 0 };
  const sb = getSupabaseClient();

  const stans = await getActiveStanPositions({ marketPda: params.marketPda });
  const totalShares = stans.reduce((acc, s) => acc + Math.max(0, Number(s.lp_shares)), 0);

  let distributed = 0;
  if (stans.length > 0 && totalShares > 0) {
    const nowIso = new Date().toISOString();
    await Promise.all(
      stans.map(async (stan) => {
        const share = Math.max(0, Number(stan.lp_shares));
        if (share <= 0) return;
        const delta = Number(((params.creatorFeeUsdc * share) / totalShares).toFixed(6));
        if (delta <= 0) return;
        distributed += delta;
        const nextAccrued = Number((Number(stan.accrued_fee_usdc) + delta).toFixed(6));
        await sb
          .from('sol_stan_positions')
          .update({ accrued_fee_usdc: nextAccrued, updated_at: nowIso })
          .eq('id', stan.id);
      }),
    );
  }

  const { error: eventErr } = await sb.from('sol_stan_fee_events').insert({
    market_pda: cleanId(params.marketPda),
    market_id_hex: cleanId(params.marketIdHex),
    topic: params.topic ?? stans[0]?.topic ?? null,
    trade_tx_sig: cleanId(params.tradeTxSig),
    trade_action: params.tradeAction,
    swap_volume_usdc: Number(params.swapVolumeUsdc.toFixed(6)),
    creator_fee_usdc: Number(params.creatorFeeUsdc.toFixed(6)),
    distributed_to_stans_usdc: Number(distributed.toFixed(6)),
    stan_count: stans.length,
  });

  if (eventErr && !isMissingStanTableError(eventErr.message)) {
    console.warn('Supabase recordStanFeeDistribution warning:', eventErr.message);
  }

  return { distributedUsdc: Number(distributed.toFixed(6)), stanCount: stans.length };
}

export async function markStanFeesClaimed(
  positionIds: string[],
  claimTxSig: string,
): Promise<StanPositionRecord[]> {
  if (positionIds.length === 0) return [];
  const sb = getSupabaseClient();
  const { data: rows, error: fetchErr } = await sb
    .from('sol_stan_positions')
    .select('*')
    .in('id', positionIds);
  if (fetchErr) throw new Error(`Supabase markStanFeesClaimed fetch error: ${fetchErr.message}`);

  const nowIso = new Date().toISOString();
  const updated: StanPositionRecord[] = [];
  for (const row of (rows ?? []) as StanPositionRecord[]) {
    const { data, error } = await sb
      .from('sol_stan_positions')
      .update({
        claimed_fee_usdc: Number(row.accrued_fee_usdc),
        claim_tx_sig: cleanId(claimTxSig),
        updated_at: nowIso,
      })
      .eq('id', row.id)
      .select('*')
      .single();
    if (error) throw new Error(`Supabase markStanFeesClaimed update error: ${error.message}`);
    updated.push(data as StanPositionRecord);
  }
  return updated;
}

export async function markStanPositionsExited(params: {
  positionIds: string[];
  exitTxSig: string;
  totalExitedUsdc: number;
  feeTxSig?: string | null;
}): Promise<StanPositionRecord[]> {
  if (params.positionIds.length === 0) return [];
  const sb = getSupabaseClient();
  const { data: rows, error: fetchErr } = await sb
    .from('sol_stan_positions')
    .select('*')
    .in('id', params.positionIds);
  if (fetchErr) throw new Error(`Supabase markStanPositionsExited fetch error: ${fetchErr.message}`);

  const list = (rows ?? []) as StanPositionRecord[];
  const totalDeposited = list.reduce((acc, r) => acc + Math.max(0, Number(r.deposited_usdc)), 0);
  const nowIso = new Date().toISOString();
  const updated: StanPositionRecord[] = [];

  for (const row of list) {
    const weight =
      totalDeposited > 0 ? Math.max(0, Number(row.deposited_usdc)) / totalDeposited : 1 / Math.max(1, list.length);
    const shareExited = Number((params.totalExitedUsdc * weight).toFixed(6));
    const { data, error } = await sb
      .from('sol_stan_positions')
      .update({
        status: 'EXITED',
        lp_shares: 0,
        claimed_fee_usdc: Number(row.accrued_fee_usdc),
        claim_tx_sig: params.feeTxSig ? cleanId(params.feeTxSig) : row.claim_tx_sig,
        exit_tx_sig: cleanId(params.exitTxSig),
        exited_usdc: shareExited,
        updated_at: nowIso,
      })
      .eq('id', row.id)
      .select('*')
      .single();
    if (error) throw new Error(`Supabase markStanPositionsExited update error: ${error.message}`);
    updated.push(data as StanPositionRecord);
  }
  return updated;
}

export async function getRecentStanFeeEvents(limit = 40): Promise<StanFeeEventRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_stan_fee_events')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    if (isMissingStanTableError(error.message)) return [];
    throw new Error(`Supabase getRecentStanFeeEvents error: ${error.message}`);
  }
  return (data ?? []) as StanFeeEventRecord[];
}

export function formatWalletAccountSummary(row: SolWalletAccountRecord): WalletAccountSummary {
  const availRaw = String(row.available_usdc_raw ?? '0');
  const lockedRaw = String(row.locked_usdc_raw ?? '0');
  return {
    userAddress: row.user_address,
    availableUsdc: Number((Number(availRaw) / 1_000_000).toFixed(6)),
    lockedUsdc: Number((Number(lockedRaw) / 1_000_000).toFixed(6)),
    availableUsdcRaw: availRaw,
    lockedUsdcRaw: lockedRaw,
  };
}

function mapWalletRpcError(message: string): Error {
  if (/INSUFFICIENT_BALANCE:/i.test(message)) {
    const clean = message.replace(/^.*INSUFFICIENT_BALANCE:\s*/i, '').trim();
    return new HttpError(400, clean || 'Insufficient Doblo deposit balance.');
  }
  if (/BELOW_PROTOCOL_MIN:|INVALID_BET_AMOUNT:|BELOW_USER_MIN:|ABOVE_USER_MAX:/i.test(message)) {
    const clean = message.replace(/^.*(?:BELOW_PROTOCOL_MIN|INVALID_BET_AMOUNT|BELOW_USER_MIN|ABOVE_USER_MAX):\s*/i, '').trim();
    return new HttpError(400, clean);
  }
  return new Error(`Supabase wallet RPC error: ${message}`);
}

export async function ensureSolWalletAccount(
  userAddress: string,
): Promise<SolWalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('sol_ensure_wallet_account', {
    p_user: cleanId(userAddress),
  });
  if (error) throw mapWalletRpcError(error.message);
  return data as SolWalletAccountRecord;
}

export async function lockSolWalletBalance(
  userAddress: string,
  amountRaw: number,
  protocolMinUsd = 0.5,
): Promise<SolWalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('sol_lock_wallet_balance_for_bet', {
    p_user: cleanId(userAddress),
    p_amount_raw: Math.round(amountRaw),
    p_protocol_min_usd: protocolMinUsd,
  });
  if (error) throw mapWalletRpcError(error.message);
  return data as SolWalletAccountRecord;
}

export async function finalizeSolWalletDebit(
  userAddress: string,
  amountRaw: number,
): Promise<SolWalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('sol_finalize_bet_debit', {
    p_user: cleanId(userAddress),
    p_amount_raw: Math.round(amountRaw),
  });
  if (error) throw mapWalletRpcError(error.message);
  return data as SolWalletAccountRecord;
}

export async function refundSolWalletLocked(
  userAddress: string,
  amountRaw: number,
): Promise<SolWalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('sol_refund_locked_bet', {
    p_user: cleanId(userAddress),
    p_amount_raw: Math.round(amountRaw),
  });
  if (error) throw mapWalletRpcError(error.message);
  return data as SolWalletAccountRecord;
}

export async function creditSolWalletBalance(
  userAddress: string,
  amountRaw: number,
): Promise<SolWalletAccountRecord> {
  const sb = getSupabaseClient();
  const { data, error } = await sb.rpc('sol_credit_wallet_balance', {
    p_user: cleanId(userAddress),
    p_amount_raw: Math.round(amountRaw),
  });
  if (error) throw mapWalletRpcError(error.message);
  return data as SolWalletAccountRecord;
}

export async function getSolWalletTransactionByHashAndType(
  txHash: string,
  type: SolWalletTxType,
): Promise<SolWalletTransactionRecord | null> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_wallet_transactions')
    .select('*')
    .eq('tx_hash', cleanId(txHash))
    .eq('type', type)
    .maybeSingle();
  if (error) {
    throw new Error(`Supabase getSolWalletTransactionByHashAndType error: ${error.message}`);
  }
  return (data as SolWalletTransactionRecord | null) ?? null;
}

export async function getSolWalletTransactions(
  userAddress: string,
  limit = 30,
): Promise<SolWalletTransactionRecord[]> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_wallet_transactions')
    .select('*')
    .eq('user_address', cleanId(userAddress))
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    throw new Error(`Supabase getSolWalletTransactions error: ${error.message}`);
  }
  return (data ?? []) as SolWalletTransactionRecord[];
}

export interface InsertSolWalletTxInput {
  user_address: string;
  type: SolWalletTxType;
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
  status: SolWalletTxStatus;
  metadata?: Record<string, unknown>;
}

export async function insertSolWalletTransaction(
  input: InsertSolWalletTxInput,
): Promise<{ row: SolWalletTransactionRecord | null; duplicate: boolean }> {
  const sb = getSupabaseClient();
  const { data, error } = await sb
    .from('sol_wallet_transactions')
    .insert({
      user_address: cleanId(input.user_address),
      type: input.type,
      token_address: input.token_address ?? null,
      token_symbol: input.token_symbol ?? 'USDC',
      token_amount_raw: input.token_amount_raw ?? String(Math.round(input.usdc_amount_raw)),
      usdc_amount_raw: Math.round(input.usdc_amount_raw),
      usd_amount: Number(input.usd_amount.toFixed(6)),
      onchain_deposit_id: input.onchain_deposit_id ?? null,
      tx_hash: input.tx_hash ? cleanId(input.tx_hash) : null,
      swap_tx_hash: input.swap_tx_hash ? cleanId(input.swap_tx_hash) : null,
      credit_tx_hash: input.credit_tx_hash ? cleanId(input.credit_tx_hash) : null,
      reference_id: input.reference_id ?? null,
      status: input.status,
      metadata: input.metadata ?? {},
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505') {
      return { row: null, duplicate: true };
    }
    throw new Error(`Supabase insertSolWalletTransaction error: ${error.message}`);
  }
  return { row: data as SolWalletTransactionRecord, duplicate: false };
}

export async function updateSolWalletTransaction(
  id: string,
  patch: Partial<{
    tx_hash: string | null;
    credit_tx_hash: string | null;
    status: SolWalletTxStatus;
    metadata: Record<string, unknown>;
  }>,
): Promise<void> {
  const sb = getSupabaseClient();
  const { error } = await sb
    .from('sol_wallet_transactions')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) {
    throw new Error(`Supabase updateSolWalletTransaction error: ${error.message}`);
  }
}
