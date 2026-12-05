'use client';

import type {
  AgentLogRecord,
  PolymarketTopic,
  PositionRecord,
  ThesisRecord,
  TopicsFeedResponse,
  WalletSummaryResponse,
  X402ReceiptRecord,
} from '@doomorbloom/shared';
import { FALLBACK_TOPICS, TOP_TOPIC_BUTTON_COUNT } from '@doomorbloom/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useConnection, useSignMessage } from 'wagmi';
import {
  authenticateWithSiwe,
  clearStoredSiweSession,
  getStoredSiweSession,
} from '@/lib/auth';
import {
  fetchDashboardSnapshot,
  subscribeToDashboardRealtime,
  subscribeToWalletRealtime,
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
  walletSummary: WalletSummaryResponse | null;
  isLoadingWallet: boolean;
  walletError: string | null;
  siweToken: string | null;
  isSigningIn: boolean;
  ensureSiweSession: () => Promise<string>;
  signOutSiwe: () => void;
  refreshWallet: () => Promise<void>;
  refreshSnapshot: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  refreshTopics: (force?: boolean) => Promise<void>;
}

const ADMIN_STORAGE_KEY = 'doomorbloom_admin_mode';

const AppContext = createContext<AppContextValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const { address, isConnected, status } = useConnection();
  const { mutateAsync: signMessageAsync } = useSignMessage();
  const siweInFlightRef = useRef<{ address: string; promise: Promise<string> } | null>(null);
  const autoPromptedAddressesRef = useRef<Set<string>>(new Set());
  const addressRef = useRef<string | undefined>(address);
  addressRef.current = address;
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;
  const walletLoadedRef = useRef(false);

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

  const [walletSummary, setWalletSummary] = useState<WalletSummaryResponse | null>(null);
  const [isLoadingWallet, setIsLoadingWallet] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [siweToken, setSiweToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);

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

  const refreshWallet = useCallback(async () => {
    if (!address || !isConnected) {
      walletLoadedRef.current = false;
      setWalletSummary(null);
      setWalletError(null);
      setIsLoadingWallet(false);
      return;
    }

    if (!walletLoadedRef.current) {
      setIsLoadingWallet(true);
    }
    try {
      const res = await fetch(`/api/backend/api/wallet/${address}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || `Failed to load wallet (HTTP ${res.status})`);
      }
      walletLoadedRef.current = true;
      setWalletSummary(json as WalletSummaryResponse);
      setWalletError(null);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : 'Failed to load wallet balance');
    } finally {
      setIsLoadingWallet(false);
    }
  }, [address, isConnected]);

  useEffect(() => {
    walletLoadedRef.current = false;
    if (!isConnected || !address) {
      setSiweToken(null);
      setWalletSummary(null);
      setWalletError(null);
      return;
    }

    const existing = getStoredSiweSession(address);
    setSiweToken(existing?.token ?? null);
    void refreshWallet();

    const unsubscribeWallet = subscribeToWalletRealtime(address, () => {
      void refreshWallet();
    });
    return () => {
      unsubscribeWallet();
    };
  }, [address, isConnected, refreshWallet]);

  const hasPendingWalletTx = useMemo(() => {
    if (!walletSummary) return false;
    return (
      walletSummary.lockedUsd > 0 ||
      walletSummary.transactions.some(
        (tx) => tx.status === 'pending' || tx.status === 'swapping' || tx.status === 'confirming',
      )
    );
  }, [walletSummary]);

  // Poll wallet summary while any deposit/bet/withdrawal is in flight
  useEffect(() => {
    if (!isConnected || !address || !hasPendingWalletTx) return;

    const timer = setInterval(() => {
      void refreshWallet();
    }, 3_500);
    return () => clearInterval(timer);
  }, [address, hasPendingWalletTx, isConnected, refreshWallet]);

  const ensureSiweSession = useCallback(async (): Promise<string> => {
    if (!address || !isConnected) {
      throw new Error('Connect your wallet first.');
    }

    const stored = getStoredSiweSession(address);
    if (stored) {
      setSiweToken(stored.token);
      return stored.token;
    }

    const targetAddress = address;
    const targetNormalized = targetAddress.toLowerCase();
    if (siweInFlightRef.current?.address === targetNormalized) {
      return siweInFlightRef.current.promise;
    }

    setIsSigningIn(true);
    const promise = authenticateWithSiwe({
      address: targetAddress,
      signMessageAsync: ({ message }) =>
        signMessageAsync({ account: targetAddress, message }),
    })
      .then((session) => {
        if (
          isConnectedRef.current &&
          addressRef.current?.toLowerCase() === targetNormalized
        ) {
          setSiweToken(session.token);
        }
        return session.token;
      })
      .finally(() => {
        if (siweInFlightRef.current?.promise === promise) {
          siweInFlightRef.current = null;
          setIsSigningIn(false);
        }
      });

    siweInFlightRef.current = { address: targetNormalized, promise };
    return promise;
  }, [address, isConnected, signMessageAsync]);

  useEffect(() => {
    if (status === 'disconnected') {
      autoPromptedAddressesRef.current.clear();
      siweInFlightRef.current = null;
      setIsSigningIn(false);
      return;
    }

    if (status !== 'connected' || !address) {
      return;
    }

    const normalizedAddress = address.toLowerCase();
    if (getStoredSiweSession(address)) {
      autoPromptedAddressesRef.current.add(normalizedAddress);
      return;
    }

    if (autoPromptedAddressesRef.current.has(normalizedAddress)) {
      return;
    }

    autoPromptedAddressesRef.current.add(normalizedAddress);
    void ensureSiweSession().catch(() => undefined);
  }, [address, ensureSiweSession, status]);

  const signOutSiwe = useCallback(() => {
    clearStoredSiweSession(address);
    setSiweToken(null);
  }, [address]);

  const refreshSnapshot = useCallback(async () => {
    try {
      const snap = await fetchDashboardSnapshot(addressRef.current);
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
        if (record.status === 'active' || record.status === 'settled' || record.status === 'failed') {
          void refreshWallet();
        }
      },
      onPositionChange: (record) => {
        setPositions((prev) => {
          const idx = prev.findIndex((item) => item.id === record.id);
          if (idx === -1) return [record, ...prev];
          const next = [...prev];
          next[idx] = record;
          return next;
        });
        if (record.status === 'WON') {
          void refreshWallet();
        }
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
  }, [refreshHealth, refreshTopics, refreshWallet]);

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
    void refreshSnapshot();
  }, [address, refreshSnapshot]);

  useEffect(() => {
    const now = Date.now();
    const hasInFlight = theses.some(
      (t) =>
        (t.status === 'queued' || t.status === 'analyzing' || t.status === 'swapping') &&
        now - Date.parse(t.created_at) < 10 * 60_000,
    );
    if (!hasInFlight) {
      return;
    }

    const timer = setInterval(() => {
      void refreshSnapshot();
    }, 3_500);
    return () => clearInterval(timer);
  }, [refreshSnapshot, theses]);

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
      walletSummary,
      isLoadingWallet,
      walletError,
      siweToken,
      isSigningIn,
      ensureSiweSession,
      signOutSiwe,
      refreshWallet,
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
      walletSummary,
      isLoadingWallet,
      walletError,
      siweToken,
      isSigningIn,
      ensureSiweSession,
      signOutSiwe,
      refreshWallet,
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
