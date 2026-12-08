'use client';

import type {
  AgentLogRecord,
  PolymarketTopic,
  PositionRecord,
  ResolverPolicyMode,
  ResolverReputationRecord,
  ResolversFeedResponse,
  SolMarketRecord,
  StanPositionRecord,
  ThesisRecord,
  TopicsFeedResponse,
} from '@doomorbloom/shared';
import { FALLBACK_TOPICS, TOP_TOPIC_BUTTON_COUNT } from '@doomorbloom/shared';
import type { SendTransactionOptions } from '@solana/wallet-adapter-base';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import type { Connection, VersionedTransaction } from '@solana/web3.js';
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
import { DEMO_WALLET_NAME } from '@/lib/demo-wallet';
import {
  fetchDevnetBalances,
  getStandardWalletAdapter,
  getWalletDevnetStatus,
  sendVersionedTxOnDevnet,
  type WalletDevnetStatus,
} from '@/lib/solana';
import {
  fetchDashboardSnapshot,
  subscribeToDashboardRealtime,
} from '@/lib/supabase';

export interface HealthPayload {
  ok: boolean;
  cluster?: string;
  slot?: number | null;
  pmAmmProgramId?: string | null;
  usdcMint?: string | null;
  wardenPubkey?: string | null;
  wardenSolBalance?: number | null;
  wardenUsdcBalance?: number | null;
  activeDevnetMarketsCount?: number;
  resolverPolicy?: {
    policyMode: ResolverPolicyMode;
    minTrustScore: number;
  };
  oracles?: {
    priceOracleMode: 'pyth_hermes' | 'spot_fallback';
    feeds: {
      pmAmmDevnet: boolean;
      polymarketGamma: boolean;
      kalshiPublic: boolean;
      jupiterPredict: boolean;
      pythHermesAuthenticated: boolean;
      spotFallback: boolean;
    };
  };
}

export interface FaucetNotice {
  text: string;
  txSig?: string | null;
  isError?: boolean;
}

interface AppContextValue {
  adminMode: boolean;
  setAdminMode: (next: boolean) => void;
  toggleAdminMode: () => void;
  walletAddress: string | null;
  isDemoWallet: boolean;
  walletDevnetStatus: WalletDevnetStatus;
  sendDevnetTransaction: (
    transaction: VersionedTransaction,
    conn?: Connection,
    options?: SendTransactionOptions,
  ) => Promise<string>;
  walletDialogOpen: boolean;
  setWalletDialogOpen: (open: boolean) => void;
  solBalance: number | null;
  usdcBalance: number | null;
  isLoadingBalances: boolean;
  refreshBalances: () => Promise<void>;
  isFundingWallet: boolean;
  fundingNotice: FaucetNotice | null;
  clearFundingNotice: () => void;
  requestTestFunds: () => Promise<void>;
  theses: ThesisRecord[];
  positions: PositionRecord[];
  markets: SolMarketRecord[];
  marketsByKey: Map<string, SolMarketRecord>;
  resolvers: ResolverReputationRecord[];
  resolversByAuthority: Map<string, ResolverReputationRecord>;
  stanPositions: StanPositionRecord[];
  stanStatsByTopic: Map<string, { stanCount: number; totalDepositedUsdc: number; totalFeesUsdc: number }>;
  resolverPolicy: { policyMode: ResolverPolicyMode; minTrustScore: number };
  refreshResolvers: (force?: boolean) => Promise<void>;
  logs: AgentLogRecord[];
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
  const { connection } = useConnection();
  const { publicKey, wallet, sendTransaction } = useWallet();

  const walletAddress = useMemo(
    () => (publicKey ? publicKey.toBase58() : null),
    [publicKey],
  );
  const isDemoWallet = wallet?.adapter.name === DEMO_WALLET_NAME;
  const walletRef = useRef<string | null>(walletAddress);
  walletRef.current = walletAddress;
  const autoFundedDemoRef = useRef<Set<string>>(new Set());

  const [walletEventsTick, setWalletEventsTick] = useState(0);
  useEffect(() => {
    const standardAdapter = getStandardWalletAdapter(wallet?.adapter);
    const eventsFeature = standardAdapter?.wallet?.features?.['standard:events'] as
      | { on?: (event: string, listener: () => void) => () => void }
      | undefined;
    if (!eventsFeature?.on) return;
    const unsubscribe = eventsFeature.on('change', () => {
      setWalletEventsTick((tick) => tick + 1);
    });
    return () => {
      unsubscribe?.();
    };
  }, [wallet]);

  const walletDevnetStatus = useMemo(
    () => {
      void walletEventsTick;
      return getWalletDevnetStatus(wallet?.adapter, walletAddress);
    },
    [wallet, walletAddress, walletEventsTick],
  );

  const sendDevnetTransaction = useCallback(
    async (
      transaction: VersionedTransaction,
      conn?: Connection,
      options?: SendTransactionOptions,
    ) => {
      return sendVersionedTxOnDevnet({
        transaction,
        connection: conn ?? connection,
        adapter: wallet?.adapter,
        walletAddress,
        fallbackSendTransaction: sendTransaction,
        options: { skipPreflight: false, ...options },
      });
    },
    [connection, sendTransaction, wallet, walletAddress],
  );

  const [walletDialogOpen, setWalletDialogOpen] = useState(false);
  const [solBalance, setSolBalance] = useState<number | null>(null);
  const [usdcBalance, setUsdcBalance] = useState<number | null>(null);
  const [isLoadingBalances, setIsLoadingBalances] = useState(false);
  const [isFundingWallet, setIsFundingWallet] = useState(false);
  const [fundingNotice, setFundingNotice] = useState<FaucetNotice | null>(null);

  const [adminMode, setAdminModeState] = useState(false);
  const [theses, setTheses] = useState<ThesisRecord[]>([]);
  const [positions, setPositions] = useState<PositionRecord[]>([]);
  const [markets, setMarkets] = useState<SolMarketRecord[]>([]);
  const [resolvers, setResolvers] = useState<ResolverReputationRecord[]>([]);
  const [stanPositions, setStanPositions] = useState<StanPositionRecord[]>([]);
  const [resolverPolicy, setResolverPolicy] = useState<{
    policyMode: ResolverPolicyMode;
    minTrustScore: number;
  }>({ policyMode: 'reputation', minTrustScore: 55 });
  const [logs, setLogs] = useState<AgentLogRecord[]>([]);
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

  const refreshBalances = useCallback(async () => {
    if (!publicKey) {
      setSolBalance(null);
      setUsdcBalance(null);
      return;
    }
    setIsLoadingBalances(true);
    try {
      const bal = await fetchDevnetBalances(connection, publicKey);
      setSolBalance(bal.sol);
      setUsdcBalance(bal.usdc);
    } catch {
      // Keep previous balances on transient RPC failure
    } finally {
      setIsLoadingBalances(false);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    void refreshBalances();
  }, [refreshBalances]);

  const clearFundingNotice = useCallback(() => setFundingNotice(null), []);

  const requestTestFunds = useCallback(async () => {
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }
    setIsFundingWallet(true);
    setFundingNotice(null);
    try {
      const res = await fetch('/api/backend/api/faucet', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wallet: walletAddress }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        amount?: number;
        solAmount?: number;
        alreadyFunded?: boolean;
        signature?: string | null;
      };
      if (!res.ok) {
        throw new Error(json.error || `Faucet failed (HTTP ${res.status})`);
      }
      if (!json.alreadyFunded && (json.amount || json.solAmount)) {
        const parts: string[] = [];
        if (json.amount && json.amount > 0) parts.push(`${json.amount.toFixed(2)} mUSDC`);
        if (json.solAmount && json.solAmount > 0) parts.push(`${json.solAmount.toFixed(3)} SOL`);
        setFundingNotice({
          text: `Warden funded ${parts.join(' + ')} for Devnet trades.`,
          txSig: json.signature ?? null,
        });
      } else {
        setFundingNotice({
          text: 'Wallet already has Devnet mUSDC & SOL.',
          txSig: null,
        });
      }
      await refreshBalances();
    } catch (err) {
      setFundingNotice({
        text: err instanceof Error ? err.message : 'Faucet request failed.',
        isError: true,
      });
    } finally {
      setIsFundingWallet(false);
    }
  }, [refreshBalances, walletAddress]);

  useEffect(() => {
    if (!isDemoWallet || !walletAddress) return;
    if (autoFundedDemoRef.current.has(walletAddress)) return;
    autoFundedDemoRef.current.add(walletAddress);
    void requestTestFunds();
  }, [isDemoWallet, requestTestFunds, walletAddress]);

  const refreshSnapshot = useCallback(async () => {
    try {
      const snap = await fetchDashboardSnapshot(walletRef.current ?? undefined);
      setTheses(snap.theses);
      setPositions(snap.positions);
      setMarkets(snap.markets);
      if (snap.resolvers.length > 0) {
        setResolvers(snap.resolvers);
      }
      setStanPositions(snap.stanPositions);
      setLogs(snap.logs);
      setSnapshotError(null);
      setSelectedThesisId((prev) =>
        prev && snap.theses.some((t) => t.id === prev) ? prev : null,
      );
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
      if (json.resolverPolicy) {
        setResolverPolicy(json.resolverPolicy);
      }
    } catch {
      // ignore transient health check failures
    }
  }, []);

  const refreshResolvers = useCallback(async (force = false) => {
    try {
      const res = await fetch(`/api/backend/api/resolvers${force ? '?refresh=1' : ''}`);
      if (!res.ok) return;
      const json = (await res.json()) as ResolversFeedResponse;
      if (json.policyMode) {
        setResolverPolicy({
          policyMode: json.policyMode,
          minTrustScore: json.minTrustScore ?? 55,
        });
      }
      if (Array.isArray(json.resolvers) && json.resolvers.length > 0) {
        setResolvers(json.resolvers);
      }
    } catch {
      // ignore transient resolver feed failures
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
      setTopicsError(err instanceof Error ? err.message : 'Failed to load topics');
    } finally {
      setIsLoadingTopics(false);
      if (force) setIsRefreshingTopics(false);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    void refreshTopics(false);
    void refreshResolvers();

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
      onMarketChange: (record) => {
        setMarkets((prev) => {
          const idx = prev.findIndex((item) => item.id === record.id);
          if (idx === -1) return [record, ...prev];
          const next = [...prev];
          next[idx] = record;
          return next;
        });
      },
      onResolverChange: (record) => {
        setResolvers((prev) => {
          const idx = prev.findIndex(
            (item) => item.authority_pubkey === record.authority_pubkey,
          );
          if (idx === -1) return [record, ...prev];
          const next = [...prev];
          next[idx] = record;
          return next;
        });
      },
      onStanPositionChange: (record) => {
        setStanPositions((prev) => {
          if (record.status !== 'ACTIVE') {
            return prev.filter((item) => item.id !== record.id);
          }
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
    });

    const healthTimer = setInterval(() => {
      void refreshHealth();
    }, 30_000);

    return () => {
      unsubscribe();
      clearInterval(healthTimer);
    };
  }, [refreshHealth, refreshResolvers, refreshTopics]);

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

  const marketsByKey = useMemo(() => {
    const map = new Map<string, SolMarketRecord>();
    for (const m of markets) {
      if (m.market_pda) map.set(m.market_pda, m);
      if (m.market_id_hex) map.set(m.market_id_hex, m);
      if (m.external_condition_id) map.set(m.external_condition_id, m);
    }
    return map;
  }, [markets]);

  const resolversByAuthority = useMemo(() => {
    const map = new Map<string, ResolverReputationRecord>();
    for (const r of resolvers) {
      map.set(r.authority_pubkey, r);
    }
    return map;
  }, [resolvers]);

  const stanStatsByTopic = useMemo(() => {
    const walletsByTopic = new Map<string, Set<string>>();
    const map = new Map<string, { stanCount: number; totalDepositedUsdc: number; totalFeesUsdc: number }>();
    for (const s of stanPositions) {
      if (s.status !== 'ACTIVE') continue;
      const key = s.topic.trim().toLowerCase();
      if (!key) continue;
      let wallets = walletsByTopic.get(key);
      if (!wallets) {
        wallets = new Set<string>();
        walletsByTopic.set(key, wallets);
      }
      wallets.add(s.wallet_address);
      const curr = map.get(key) ?? { stanCount: 0, totalDepositedUsdc: 0, totalFeesUsdc: 0 };
      curr.stanCount = wallets.size;
      curr.totalDepositedUsdc += Number(s.deposited_usdc ?? 0);
      curr.totalFeesUsdc += Number(s.accrued_fee_usdc ?? 0);
      map.set(key, curr);
    }
    return map;
  }, [stanPositions]);

  useEffect(() => {
    void refreshSnapshot();
  }, [walletAddress, refreshSnapshot]);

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
      walletAddress,
      isDemoWallet,
      walletDevnetStatus,
      sendDevnetTransaction,
      walletDialogOpen,
      setWalletDialogOpen,
      solBalance,
      usdcBalance,
      isLoadingBalances,
      refreshBalances,
      isFundingWallet,
      fundingNotice,
      clearFundingNotice,
      requestTestFunds,
      theses,
      positions,
      markets,
      marketsByKey,
      resolvers,
      resolversByAuthority,
      stanPositions,
      stanStatsByTopic,
      resolverPolicy,
      refreshResolvers,
      logs,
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
      walletAddress,
      walletDevnetStatus,
      sendDevnetTransaction,
      walletDialogOpen,
      solBalance,
      usdcBalance,
      isLoadingBalances,
      refreshBalances,
      theses,
      positions,
      markets,
      marketsByKey,
      resolvers,
      resolversByAuthority,
      stanPositions,
      stanStatsByTopic,
      resolverPolicy,
      refreshResolvers,
      logs,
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
