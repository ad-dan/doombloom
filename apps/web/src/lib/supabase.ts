import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AgentLogRecord,
  PositionRecord,
  ThesisRecord,
  X402ReceiptRecord,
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
  x402Receipts: X402ReceiptRecord[];
}

export async function fetchDashboardSnapshot(): Promise<DashboardSnapshot> {
  const sb = getSupabaseBrowserClient();
  if (!sb) {
    return { theses: [], positions: [], logs: [], x402Receipts: [] };
  }

  const [thesesRes, positionsRes, logsRes, receiptsRes] = await Promise.all([
    sb.from('theses').select('*').order('created_at', { ascending: false }).limit(25),
    sb.from('positions').select('*').order('updated_at', { ascending: false }).limit(100),
    sb.from('agent_logs').select('*').order('created_at', { ascending: false }).limit(120),
    sb.from('x402_receipts').select('*').order('created_at', { ascending: false }).limit(20),
  ]);

  if (thesesRes.error) throw new Error(thesesRes.error.message);
  if (positionsRes.error) throw new Error(positionsRes.error.message);
  if (logsRes.error) throw new Error(logsRes.error.message);
  if (receiptsRes.error) throw new Error(receiptsRes.error.message);

  return {
    theses: (thesesRes.data ?? []) as ThesisRecord[],
    positions: (positionsRes.data ?? []) as PositionRecord[],
    logs: (logsRes.data ?? []) as AgentLogRecord[],
    x402Receipts: (receiptsRes.data ?? []) as X402ReceiptRecord[],
  };
}

export function subscribeToDashboardRealtime(callbacks: {
  onThesisChange: (record: ThesisRecord) => void;
  onPositionChange: (record: PositionRecord) => void;
  onAgentLogInsert: (record: AgentLogRecord) => void;
  onReceiptInsert?: (record: X402ReceiptRecord) => void;
  onStatus?: (status: string) => void;
}): () => void {
  const sb = getSupabaseBrowserClient();
  if (!sb) return () => undefined;

  const channel: RealtimeChannel = sb
    .channel('doomorbloom-dashboard-live')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'theses' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onThesisChange(payload.new as ThesisRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'positions' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onPositionChange(payload.new as PositionRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'agent_logs' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onAgentLogInsert(payload.new as AgentLogRecord);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'x402_receipts' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          callbacks.onReceiptInsert?.(payload.new as X402ReceiptRecord);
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

  const normalized = userAddress.toLowerCase();
  const channel: RealtimeChannel = sb
    .channel(`doomorbloom-wallet-${normalized}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'wallet_accounts',
        filter: `user_address=eq.${normalized}`,
      },
      () => onWalletUpdate(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'wallet_transactions',
        filter: `user_address=eq.${normalized}`,
      },
      () => onWalletUpdate(),
    )
    .subscribe();

  return () => {
    void sb.removeChannel(channel);
  };
}
