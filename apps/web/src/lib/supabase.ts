import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AgentLogRecord,
  PositionRecord,
  ResolverReputationRecord,
  SolMarketRecord,
  SolWalletAccountRecord,
  SolWalletTransactionRecord,
  StanPositionRecord,
  ThesisRecord,
} from '@doomorbloom/shared';

let browserClient: SupabaseClient | null = null;

export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (browserClient) return browserClient;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;

  browserClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return browserClient;
}

export interface DashboardSnapshot {
  theses: ThesisRecord[];
  positions: PositionRecord[];
  logs: AgentLogRecord[];
  markets: SolMarketRecord[];
  resolvers: ResolverReputationRecord[];
  stanPositions: StanPositionRecord[];
}

export async function fetchDashboardSnapshot(userAddress?: string): Promise<DashboardSnapshot> {
  const sb = getSupabaseBrowserClient();
  if (!sb) {
    return { theses: [], positions: [], logs: [], markets: [], resolvers: [], stanPositions: [] };
  }

  const normalizedUser = userAddress?.trim() || null;

  const [thesesRes, positionsRes, logsRes, marketsRes, resolversRes, stanRes, userThesesRes] =
    await Promise.all([
      sb.from('sol_theses').select('*').order('created_at', { ascending: false }).limit(60),
      sb.from('sol_positions').select('*').order('updated_at', { ascending: false }).limit(150),
      sb.from('sol_agent_logs').select('*').order('created_at', { ascending: false }).limit(120),
      sb.from('sol_markets').select('*').order('updated_at', { ascending: false }).limit(200),
      sb
        .from('sol_resolver_reputation')
        .select('*')
        .order('trust_score', { ascending: false })
        .limit(200),
      sb
        .from('sol_stan_positions')
        .select('*')
        .eq('status', 'ACTIVE')
        .order('updated_at', { ascending: false })
        .limit(300),
      normalizedUser
        ? sb
            .from('sol_theses')
            .select('*')
            .eq('user_address', normalizedUser)
            .order('created_at', { ascending: false })
            .limit(100)
        : Promise.resolve({ data: null, error: null }),
    ]);

  if (thesesRes.error) throw new Error(thesesRes.error.message);
  if (positionsRes.error) throw new Error(positionsRes.error.message);
  if (logsRes.error) throw new Error(logsRes.error.message);
  if (marketsRes.error) throw new Error(marketsRes.error.message);
  if (userThesesRes.error) throw new Error(userThesesRes.error.message);

  const thesisMap = new Map<string, ThesisRecord>();
  for (const row of (thesesRes.data ?? []) as ThesisRecord[]) {
    thesisMap.set(row.id, row);
  }
  const userTheses = (userThesesRes.data ?? []) as ThesisRecord[];
  for (const row of userTheses) {
    thesisMap.set(row.id, row);
  }

  const positionMap = new Map<string, PositionRecord>();
  for (const row of (positionsRes.data ?? []) as PositionRecord[]) {
    positionMap.set(row.id, row);
  }

  if (userTheses.length > 0) {
    const userThesisIds = userTheses.map((t) => t.id);
    const userPosRes = await sb.from('sol_positions').select('*').in('thesis_id', userThesisIds);
    if (userPosRes.error) throw new Error(userPosRes.error.message);
    for (const row of (userPosRes.data ?? []) as PositionRecord[]) {
      positionMap.set(row.id, row);
    }
  }

  const mergedTheses = Array.from(thesisMap.values()).sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
  const mergedPositions = Array.from(positionMap.values()).sort(
    (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at),
  );

  return {
    theses: mergedTheses,
    positions: mergedPositions,
    logs: (logsRes.data ?? []) as AgentLogRecord[],
    markets: (marketsRes.data ?? []) as SolMarketRecord[],
    resolvers: resolversRes.error ? [] : ((resolversRes.data ?? []) as ResolverReputationRecord[]),
    stanPositions: stanRes.error ? [] : ((stanRes.data ?? []) as StanPositionRecord[]),
  };
}

export function subscribeToDashboardRealtime(callbacks: {
  onThesisChange: (record: ThesisRecord) => void;
  onPositionChange: (record: PositionRecord) => void;
  onMarketChange: (record: SolMarketRecord) => void;
  onResolverChange?: (record: ResolverReputationRecord) => void;
  onStanPositionChange?: (record: StanPositionRecord) => void;
  onWalletAccountChange?: (record: SolWalletAccountRecord) => void;
  onWalletTransactionChange?: (record: SolWalletTransactionRecord) => void;
  onAgentLogInsert: (record: AgentLogRecord) => void;
  onStatus?: (status: string) => void;
}): () => void {
  const sb = getSupabaseBrowserClient();
  if (!sb) return () => undefined;

  const channel: RealtimeChannel = sb
    .channel('doomorbloom-sol-dashboard-live')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sol_theses' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onThesisChange(payload.new as ThesisRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sol_positions' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onPositionChange(payload.new as PositionRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sol_markets' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onMarketChange(payload.new as SolMarketRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sol_resolver_reputation' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onResolverChange?.(payload.new as ResolverReputationRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sol_stan_positions' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onStanPositionChange?.(payload.new as StanPositionRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'sol_agent_logs' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onAgentLogInsert(payload.new as AgentLogRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sol_wallet_accounts' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onWalletAccountChange?.(payload.new as SolWalletAccountRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sol_wallet_transactions' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onWalletTransactionChange?.(payload.new as SolWalletTransactionRecord);
        }
      },
    )
    .subscribe((status) => {
      callbacks.onStatus?.(status);
    });

  return () => {
    void sb.removeChannel(channel);
  };
}
