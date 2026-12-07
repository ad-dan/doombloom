import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AgentLogRecord,
  PositionRecord,
  ThesisRecord,
} from '@doomorbloom/shared';

let browserClient: SupabaseClient | null = null;

function normalizeChainAddress(address: string): string {
  const trimmed = address.trim();
  return /^0x[0-9a-fA-F]+$/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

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
}

export async function fetchDashboardSnapshot(userAddress?: string): Promise<DashboardSnapshot> {
  const sb = getSupabaseBrowserClient();
  if (!sb) {
    return { theses: [], positions: [], logs: [] };
  }

  const normalizedUser = userAddress?.trim() ? normalizeChainAddress(userAddress) : null;

  const [thesesRes, positionsRes, logsRes, userThesesRes] = await Promise.all([
    sb.from('sol_theses').select('*').order('created_at', { ascending: false }).limit(25),
    sb.from('sol_positions').select('*').order('updated_at', { ascending: false }).limit(100),
    sb.from('sol_agent_logs').select('*').order('created_at', { ascending: false }).limit(120),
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
  };
}

export function subscribeToDashboardRealtime(callbacks: {
  onThesisChange: (record: ThesisRecord) => void;
  onPositionChange: (record: PositionRecord) => void;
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
      { event: 'INSERT', schema: 'public', table: 'sol_agent_logs' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onAgentLogInsert(payload.new as AgentLogRecord);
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

export function subscribeToWalletRealtime(
  userAddress: string,
  onWalletUpdate: () => void,
): () => void {
  const sb = getSupabaseBrowserClient();
  if (!sb || !userAddress) return () => undefined;

  const normalized = normalizeChainAddress(userAddress);
  const channel: RealtimeChannel = sb
    .channel(`doomorbloom-sol-wallet-${normalized}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'sol_wallet_accounts',
        filter: `user_address=eq.${normalized}`,
      },
      () => onWalletUpdate(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'sol_wallet_transactions',
        filter: `user_address=eq.${normalized}`,
      },
      () => onWalletUpdate(),
    )
    .subscribe();

  return () => {
    void sb.removeChannel(channel);
  };
}
