'use client';

import type {
  AgentLogRecord,
  PolymarketTopic,
  PositionRecord,
  ThesisRecord,
  TopicsFeedResponse,
  X402ReceiptRecord,
} from '@doomorbloom/shared';
import { FALLBACK_TOPICS, TOP_TOPIC_BUTTON_COUNT } from '@doomorbloom/shared';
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
  topicsFeed: TopicsFeedResponse | null;
  topics: PolymarketTopic[];
  topTopics: PolymarketTopic[];
  isLoadingTopics: boolean;
  isRefreshingTopics: boolean;
  topicsError: string | null;
  refreshSnapshot: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  refreshTopics: (force?: boolean) => Promise<void>;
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
  const [topicsFeed, setTopicsFeed] = useState<TopicsFeedResponse | null>(null);
  const [isLoadingTopics, setIsLoadingTopics] = useState(true);
  const [isRefreshingTopics, setIsRefreshingTopics] = useState(false);
  const [topicsError, setTopicsError] = useState<string | null>(null);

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

  const refreshTopics = useCallback(async (force = false) => {
    if (force) setIsRefreshingTopics(true);
    try {
      const res = await fetch('/api/topics', {
        method: force ? 'POST' : 'GET',
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`Topics endpoint returned HTTP ${res.status}`);
      }
      const json = (await res.json()) as TopicsFeedResponse;
      if (Array.isArray(json.topics) && json.topics.length > 0) {
        setTopicsFeed(json);
        setTopicsError(null);
      }
    } catch (err) {
      setTopicsError(err instanceof Error ? err.message : 'Failed to load Polymarket topics');
    } finally {
      setIsLoadingTopics(false);
      if (force) setIsRefreshingTopics(false);
    }
  }, []);

  useEffect(() => {
    void refreshSnapshot();
    void refreshHealth();
    void refreshTopics(false);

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
  }, [refreshHealth, refreshSnapshot, refreshTopics]);

  useEffect(() => {
    const checkRefreshIfStale = () => {
      if (!topicsFeed?.nextRefreshAt) return;
      const nextTs = Date.parse(topicsFeed.nextRefreshAt);
      if (Number.isFinite(nextTs) && Date.now() >= nextTs) {
        void refreshTopics(false);
      }
    };

    const intervalMs = Math.max(
      60_000,
      Math.min(topicsFeed?.refreshIntervalMs ?? 15 * 60_000, 15 * 60_000),
    );
    const topicTimer = setInterval(() => {
      void refreshTopics(false);
    }, intervalMs);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkRefreshIfStale();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(topicTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshTopics, topicsFeed?.nextRefreshAt, topicsFeed?.refreshIntervalMs]);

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

  const topics = useMemo(
    () => (topicsFeed?.topics.length ? topicsFeed.topics : [...FALLBACK_TOPICS]),
    [topicsFeed],
  );

  const topTopics = useMemo(
    () =>
      (topicsFeed?.topTopics.length ? topicsFeed.topTopics : topics).slice(
        0,
        TOP_TOPIC_BUTTON_COUNT,
      ),
    [topics, topicsFeed],
  );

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
      topicsFeed,
      topics,
      topTopics,
      isLoadingTopics,
      isRefreshingTopics,
      topicsError,
      refreshSnapshot,
      refreshHealth,
      refreshTopics,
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
      topicsFeed,
      topics,
      topTopics,
      isLoadingTopics,
      isRefreshingTopics,
      topicsError,
      refreshSnapshot,
      refreshHealth,
      refreshTopics,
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
