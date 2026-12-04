'use client';

import type {
  AgentLogRecord,
  PositionRecord,
  ThesisRecord,
  X402ReceiptRecord,
} from '@doomorbloom/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  fetchDashboardSnapshot,
  subscribeToDashboardRealtime,
} from '@/lib/supabase';

export interface HealthPayload {
  ok: boolean;
  blockNumber?: string;
  bloxchainAccount?: string;
  balances?: {
    eth: string;
    weth: string;
    usdc: string;
    marketSimReserveUsdc: string;
  };
}

interface AppContextValue {
  adminMode: boolean;
  setAdminMode: (next: boolean) => void;
  toggleAdminMode: () => void;
  theses: ThesisRecord[];
  positions: PositionRecord[];
  logs: AgentLogRecord[];
  x402Receipts: X402ReceiptRecord[];
  selectedThesisId: string | null;
  setSelectedThesisId: (id: string | null) => void;
  activeThesis: ThesisRecord | null;
  realtimeStatus: string;
  snapshotError: string | null;
  isLoadingSnapshot: boolean;
  health: HealthPayload | null;
  refreshSnapshot: () => Promise<void>;
  refreshHealth: () => Promise<void>;
}

const ADMIN_STORAGE_KEY = 'doomorbloom_admin_mode';

const AppContext = createContext<AppContextValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [adminMode, setAdminModeState] = useState(false);
  const [theses, setTheses] = useState<ThesisRecord[]>([]);
  const [positions, setPositions] = useState<PositionRecord[]>([]);
  const [logs, setLogs] = useState<AgentLogRecord[]>([]);
  const [x402Receipts, setX402Receipts] = useState<X402ReceiptRecord[]>([]);
  const [selectedThesisId, setSelectedThesisId] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<string>('CONNECTING');
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [isLoadingSnapshot, setIsLoadingSnapshot] = useState(true);
  const [health, setHealth] = useState<HealthPayload | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlAdmin = params.get('admin');
      if (urlAdmin === '1' || urlAdmin === 'true') {
        window.localStorage.setItem(ADMIN_STORAGE_KEY, '1');
        setAdminModeState(true);
        return;
      }
      if (urlAdmin === '0' || urlAdmin === 'false') {
        window.localStorage.setItem(ADMIN_STORAGE_KEY, '0');
        setAdminModeState(false);
        return;
      }
      setAdminModeState(window.localStorage.getItem(ADMIN_STORAGE_KEY) === '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const setAdminMode = useCallback((next: boolean) => {
    setAdminModeState(next);
    try {
      window.localStorage.setItem(ADMIN_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleAdminMode = useCallback(() => {
    setAdminMode(!adminMode);
  }, [adminMode, setAdminMode]);

  const refreshSnapshot = useCallback(async () => {
    try {
      const snap = await fetchDashboardSnapshot();
      setTheses(snap.theses);
      setPositions(snap.positions);
      setLogs(snap.logs);
      setX402Receipts(snap.x402Receipts);
      setSnapshotError(null);
      setSelectedThesisId((prev) => {
        if (prev && snap.theses.some((t) => t.id === prev)) return prev;
        return snap.theses[0]?.id ?? null;
      });
    } catch (err) {
      setSnapshotError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setIsLoadingSnapshot(false);
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/backend/health');
      if (!res.ok) return;
      const json = (await res.json()) as HealthPayload;
      setHealth(json);
    } catch {
      // ignore transient health check failures
    }
  }, []);

  useEffect(() => {
    void refreshSnapshot();
    void refreshHealth();

    const unsubscribe = subscribeToDashboardRealtime({
      onStatus: setRealtimeStatus,
      onThesisChange: (record) => {
        setTheses((prev) => {
          const idx = prev.findIndex((item) => item.id === record.id);
          if (idx === -1) return [record, ...prev];
          const next = [...prev];
          next[idx] = record;
          return next;
        });
        setSelectedThesisId((prev) => prev ?? record.id);
      },
      onPositionChange: (record) => {
        setPositions((prev) => {
          const idx = prev.findIndex((item) => item.id === record.id);
          if (idx === -1) return [record, ...prev];
          const next = [...prev];
          next[idx] = record;
          return next;
        });
      },
      onAgentLogInsert: (record) => {
        setLogs((prev) => {
          if (prev.some((item) => item.id === record.id)) return prev;
          return [record, ...prev].slice(0, 150);
        });
      },
      onReceiptInsert: (record) => {
        setX402Receipts((prev) => {
          if (prev.some((item) => item.tx_hash === record.tx_hash)) return prev;
          return [record, ...prev];
        });
      },
    });

    const healthTimer = setInterval(() => {
      void refreshHealth();
    }, 30_000);

    return () => {
      unsubscribe();
      clearInterval(healthTimer);
    };
  }, [refreshHealth, refreshSnapshot]);

  const activeThesis = useMemo(() => {
    if (theses.length === 0) return null;
    return theses.find((t) => t.id === selectedThesisId) ?? theses[0];
  }, [selectedThesisId, theses]);

  useEffect(() => {
    if (
      !activeThesis ||
      (activeThesis.status !== 'queued' &&
        activeThesis.status !== 'analyzing' &&
        activeThesis.status !== 'swapping')
    ) {
      return;
    }

    const timer = setInterval(() => {
      void refreshSnapshot();
    }, 3_500);
    return () => clearInterval(timer);
  }, [activeThesis, refreshSnapshot]);

  const value = useMemo<AppContextValue>(
    () => ({
      adminMode,
      setAdminMode,
      toggleAdminMode,
      theses,
      positions,
      logs,
      x402Receipts,
      selectedThesisId,
      setSelectedThesisId,
      activeThesis,
      realtimeStatus,
      snapshotError,
      isLoadingSnapshot,
      health,
      refreshSnapshot,
      refreshHealth,
    }),
    [
      adminMode,
      setAdminMode,
      toggleAdminMode,
      theses,
      positions,
      logs,
      x402Receipts,
      selectedThesisId,
      activeThesis,
      realtimeStatus,
      snapshotError,
      isLoadingSnapshot,
      health,
      refreshSnapshot,
      refreshHealth,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppState(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppState must be used inside AppStateProvider');
  }
  return ctx;
}
