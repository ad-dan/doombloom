'use client';

import type {
  AgentLogRecord,
  ExecuteTradeResponse,
  PolymarketTopic,
  PositionRecord,
  ResolverPolicyMode,
  ResolverReputationRecord,
  ResolversFeedResponse,
  SolMarketRecord,
  SolWalletTransactionRecord,
  StanPositionRecord,
  ThesisEntryMode,
  ThesisLegBlueprint,
  ThesisRecord,
  TopicsFeedResponse,
  TradeAction,
  WalletAccountOverviewResponse,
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
import { formatUsd } from '@/lib/format';
import type {
  AppToast,
  CreateToastInput,
  ToastBadgeTone,
  UpdateToastInput,
} from '@/components/ToastStack';
import {
  fetchDevnetBalances,
  getStandardWalletAdapter,
  getWalletDevnetStatus,
  sendVersionedTxOnDevnet,
  signWalletMessage,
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

export interface BackgroundTradeParams {
  thesisId?: string;
  action: TradeAction;
  topic: string;
  stance: 'doom' | 'bloom';
  amountUsd: number;
  entryMode: ThesisEntryMode;
  rawText?: string | null;
  isPublic: boolean;
  counterTake?: string | null;
  legs?: ThesisLegBlueprint[];
  onConfirmed?: (thesisId: string, signature: string) => void;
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
  onchainUsdcBalance: number | null;
  depositBalance: number | null;
  pendingReservedUsd: number;
  lockedBalance: number | null;
  vaultAddress: string | null;
  walletTransactions: SolWalletTransactionRecord[];
  sessionAuthenticated: boolean;
  ensureSession: () => Promise<string>;
  authorizedFetch: (url: string, init?: RequestInit) => Promise<Response>;
  isLoadingBalances: boolean;
  refreshBalances: () => Promise<void>;
  reserveBalance: (amountUsd: number) => () => void;
  toasts: AppToast[];
  pushToast: (input: CreateToastInput) => string;
  updateToast: (id: string, patch: UpdateToastInput) => void;
  dismissToast: (id: string) => void;
  submitBackgroundTrade: (params: BackgroundTradeParams) => void;
  submitBackgroundWithdraw: (amountUsd: number) => void;
  isFundingWallet: boolean;
  requestTestFunds: (options?: { silent?: boolean }) => Promise<void>;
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
const SESSION_STORAGE_KEY = 'doomorbloom_session_v1';

interface StoredWalletSession {
  walletAddress: string;
  token: string;
  expiresAt: number;
}

function loadStoredSession(walletAddress: string | null): StoredWalletSession | null {
  if (typeof window === 'undefined' || !walletAddress) return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredWalletSession>;
    if (
      parsed.walletAddress === walletAddress &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      typeof parsed.expiresAt === 'number' &&
      parsed.expiresAt > Date.now() + 30_000
    ) {
      return parsed as StoredWalletSession;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveStoredSession(session: StoredWalletSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const { connection } = useConnection();
  const { publicKey, wallet, sendTransaction, signMessage } = useWallet();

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
  const [onchainUsdcBalance, setOnchainUsdcBalance] = useState<number | null>(null);
  const [rawDepositBalance, setRawDepositBalance] = useState<number | null>(null);
  const [pendingReservedUsd, setPendingReservedUsd] = useState(0);
  const [lockedBalance, setLockedBalance] = useState<number | null>(null);
  const [vaultAddress, setVaultAddress] = useState<string | null>(null);
  const [walletTransactions, setWalletTransactions] = useState<SolWalletTransactionRecord[]>([]);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const sessionInFlightRef = useRef<Promise<string> | null>(null);
  const [isLoadingBalances, setIsLoadingBalances] = useState(false);
  const [isFundingWallet, setIsFundingWallet] = useState(false);
  const [toasts, setToasts] = useState<AppToast[]>([]);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const toastSeqRef = useRef(0);

  const depositBalance = useMemo(() => {
    if (rawDepositBalance === null) return null;
    return Math.max(0, Number((rawDepositBalance - pendingReservedUsd).toFixed(6)));
  }, [pendingReservedUsd, rawDepositBalance]);

  const clearToastTimer = useCallback((id: string) => {
    const existing = toastTimersRef.current.get(id);
    if (existing) {
      clearTimeout(existing);
      toastTimersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      clearToastTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearToastTimer],
  );

  const scheduleSuccessDismiss = useCallback(
    (id: string) => {
      clearToastTimer(id);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 5500);
      toastTimersRef.current.set(id, timer);
    },
    [clearToastTimer],
  );

  const pushToast = useCallback(
    (input: CreateToastInput): string => {
      const id = input.id ?? `toast-${Date.now()}-${++toastSeqRef.current}`;
      const next: AppToast = {
        ...input,
        id,
        createdAt: Date.now(),
      };
      setToasts((prev) => [...prev.filter((item) => item.id !== id), next].slice(-5));
      if (next.status === 'success') {
        scheduleSuccessDismiss(id);
      } else {
        clearToastTimer(id);
      }
      return id;
    },
    [clearToastTimer, scheduleSuccessDismiss],
  );

  const updateToast = useCallback(
    (id: string, patch: UpdateToastInput) => {
      setToasts((prev) => {
        const exists = prev.some((item) => item.id === id);
        if (!exists) {
          // If the user dismissed a pending toast and it later failed, re-surface the error.
          if (patch.status === 'error' && patch.title) {
            const resurfaced: AppToast = {
              id,
              status: 'error',
              title: patch.title,
              description: patch.description ?? null,
              badge: patch.badge ?? null,
              badgeTone: patch.badgeTone,
              txSig: patch.txSig ?? null,
              retryLabel: patch.retryLabel,
              onRetry: patch.onRetry,
              createdAt: Date.now(),
            };
            return [...prev, resurfaced].slice(-5);
          }
          return prev;
        }
        return prev.map((item) => (item.id === id ? { ...item, ...patch } : item));
      });
      if (patch.status === 'success') {
        scheduleSuccessDismiss(id);
      } else if (patch.status === 'error' || patch.status === 'pending') {
        clearToastTimer(id);
      }
    },
    [clearToastTimer, scheduleSuccessDismiss],
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const reserveBalance = useCallback((amountUsd: number) => {
    const safeAmount = Number.isFinite(amountUsd) && amountUsd > 0 ? amountUsd : 0;
    if (safeAmount <= 0) {
      return () => undefined;
    }
    setPendingReservedUsd((prev) => Number((prev + safeAmount).toFixed(6)));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setPendingReservedUsd((prev) => Math.max(0, Number((prev - safeAmount).toFixed(6))));
    };
  }, []);

  useEffect(() => {
    const stored = loadStoredSession(walletAddress);
    setSessionToken(stored ? stored.token : null);
    sessionInFlightRef.current = null;
  }, [walletAddress]);

  const clearSession = useCallback(() => {
    setSessionToken(null);
    saveStoredSession(null);
  }, []);

  const ensureSession = useCallback(async (): Promise<string> => {
    if (!walletAddress) {
      throw new Error('Connect your wallet first.');
    }
    const existing = loadStoredSession(walletAddress);
    if (existing) {
      setSessionToken(existing.token);
      return existing.token;
    }
    if (sessionInFlightRef.current) {
      return sessionInFlightRef.current;
    }

    const promise = (async () => {
      const challengeRes = await fetch('/api/backend/api/auth/challenge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userAddress: walletAddress }),
      });
      const challengeJson = (await challengeRes.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
      };
      if (!challengeRes.ok || !challengeJson.message) {
        throw new Error(challengeJson.error || 'Could not start wallet sign-in.');
      }

      const signature = await signWalletMessage({
        message: challengeJson.message,
        adapter: wallet?.adapter,
        walletAddress,
        fallbackSignMessage: signMessage,
      });

      const verifyRes = await fetch('/api/backend/api/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userAddress: walletAddress,
          message: challengeJson.message,
          signature,
        }),
      });
      const verifyJson = (await verifyRes.json().catch(() => ({}))) as {
        token?: string;
        expiresAt?: number;
        error?: string;
      };
      if (!verifyRes.ok || !verifyJson.token || !verifyJson.expiresAt) {
        throw new Error(verifyJson.error || 'Wallet sign-in verification failed.');
      }

      const nextSession: StoredWalletSession = {
        walletAddress,
        token: verifyJson.token,
        expiresAt: verifyJson.expiresAt,
      };
      saveStoredSession(nextSession);
      setSessionToken(verifyJson.token);
      return verifyJson.token;
    })().finally(() => {
      sessionInFlightRef.current = null;
    });

    sessionInFlightRef.current = promise;
    return promise;
  }, [signMessage, wallet, walletAddress]);

  const authorizedFetch = useCallback(
    async (url: string, init?: RequestInit): Promise<Response> => {
      const token = await ensureSession();
      const headers = new Headers(init?.headers);
      headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        clearSession();
        if (isDemoWallet) {
          const refreshed = await ensureSession();
          const retryHeaders = new Headers(init?.headers);
          retryHeaders.set('Authorization', `Bearer ${refreshed}`);
          return fetch(url, { ...init, headers: retryHeaders });
        }
      }
      return res;
    },
    [clearSession, ensureSession, isDemoWallet],
  );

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
    if (!publicKey || !walletAddress) {
      setSolBalance(null);
      setOnchainUsdcBalance(null);
      setRawDepositBalance(null);
      setLockedBalance(null);
      setWalletTransactions([]);
      return;
    }
    setIsLoadingBalances(true);
    try {
      const [onchainRes, accountRes] = await Promise.all([
        fetchDevnetBalances(connection, publicKey).catch(() => null),
        fetch(`/api/backend/api/wallet/account?wallet=${encodeURIComponent(walletAddress)}`, {
          cache: 'no-store',
        })
          .then((r) => (r.ok ? (r.json() as Promise<WalletAccountOverviewResponse>) : null))
          .catch(() => null),
      ]);

      if (onchainRes) {
        setSolBalance(onchainRes.sol);
        setOnchainUsdcBalance(onchainRes.usdc);
      }
      if (accountRes) {
        setRawDepositBalance(accountRes.account.availableUsdc);
        setLockedBalance(accountRes.account.lockedUsdc);
        setVaultAddress(accountRes.vaultAddress);
        setWalletTransactions(accountRes.transactions);
      }
    } catch {
      // Keep previous balances on transient failures
    } finally {
      setIsLoadingBalances(false);
    }
  }, [connection, publicKey, walletAddress]);

  useEffect(() => {
    void refreshBalances();
  }, [refreshBalances]);

  const requestTestFundsRef = useRef<(options?: { silent?: boolean }) => Promise<void>>(
    async () => undefined,
  );

  const requestTestFunds = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!walletAddress) {
        setWalletDialogOpen(true);
        return;
      }
      const silent = Boolean(options?.silent);
      setIsFundingWallet(true);
      const toastId = silent
        ? null
        : pushToast({
            status: 'pending',
            badge: 'FAUCET',
            badgeTone: 'bloom',
            title: 'Adding $25 Test USDC…',
            description: 'Crediting your Doblo balance',
          });
      try {
        const res = await fetch('/api/backend/api/faucet', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ wallet: walletAddress }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          amount?: number;
          alreadyFunded?: boolean;
          signature?: string | null;
        };
        if (!res.ok) {
          throw new Error(json.error || `Faucet failed (HTTP ${res.status})`);
        }
        if (!json.alreadyFunded && json.amount) {
          if (toastId) {
            updateToast(toastId, {
              status: 'success',
              badge: 'FAUCET',
              badgeTone: 'bloom',
              title: `Added ${formatUsd(json.amount)} Test USDC`,
              description: 'Available in your Doblo balance.',
              txSig: json.signature ?? null,
            });
          } else {
            pushToast({
              status: 'success',
              badge: 'FAUCET',
              badgeTone: 'bloom',
              title: `Added ${formatUsd(json.amount)} Test USDC`,
              description: 'Demo balance ready to trade.',
              txSig: json.signature ?? null,
            });
          }
        } else if (toastId) {
          updateToast(toastId, {
            status: 'success',
            badge: 'FAUCET',
            badgeTone: 'neutral',
            title: 'Balance already funded',
            description: 'Your Doblo balance already has at least $25.00.',
          });
        }
        await refreshBalances();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Faucet request failed.';
        if (toastId) {
          updateToast(toastId, {
            status: 'error',
            badge: 'FAUCET',
            badgeTone: 'bloom',
            title: 'Faucet request failed',
            description: msg,
            retryLabel: 'Retry',
            onRetry: () => void requestTestFundsRef.current(),
          });
        }
      } finally {
        setIsFundingWallet(false);
      }
    },
    [pushToast, refreshBalances, updateToast, walletAddress],
  );

  requestTestFundsRef.current = requestTestFunds;

  useEffect(() => {
    if (!isDemoWallet || !walletAddress) return;
    if (autoFundedDemoRef.current.has(walletAddress)) return;
    autoFundedDemoRef.current.add(walletAddress);
    void ensureSession().catch(() => undefined);
    void requestTestFunds({ silent: true });
  }, [ensureSession, isDemoWallet, requestTestFunds, walletAddress]);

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
      onWalletAccountChange: (record) => {
        if (record.user_address !== walletRef.current) return;
        setRawDepositBalance(Number((Number(record.available_usdc_raw ?? 0) / 1_000_000).toFixed(6)));
        setLockedBalance(Number((Number(record.locked_usdc_raw ?? 0) / 1_000_000).toFixed(6)));
      },
      onWalletTransactionChange: (record) => {
        if (record.user_address !== walletRef.current) return;
        setWalletTransactions((prev) => {
          const idx = prev.findIndex((item) => item.id === record.id);
          if (idx === -1) return [record, ...prev].slice(0, 30);
          const next = [...prev];
          next[idx] = record;
          return next;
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

  const submitBackgroundTradeRef = useRef<(params: BackgroundTradeParams) => void>(() => undefined);

  const submitBackgroundTrade = useCallback(
    (params: BackgroundTradeParams) => {
      const activeWallet = walletRef.current;
      if (!activeWallet) {
        setWalletDialogOpen(true);
        return;
      }

      const badgeLabel =
        params.action === 'ORIGINAL' ? params.stance.toUpperCase() : params.action;
      const badgeTone: ToastBadgeTone =
        params.action === 'FADE'
          ? 'doom'
          : params.action === 'APE'
            ? 'bloom'
            : params.stance === 'doom'
              ? 'doom'
              : 'bloom';

      const needsSignInPrompt = !sessionToken && !isDemoWallet;
      const release = reserveBalance(params.amountUsd);
      const toastId = pushToast({
        status: 'pending',
        badge: badgeLabel,
        badgeTone,
        title: `Placing ${formatUsd(params.amountUsd)} on ${params.topic}…`,
        description: needsSignInPrompt
          ? 'Approve sign-in in your wallet…'
          : 'Executing from your Doblo balance',
      });

      void (async () => {
        try {
          if (needsSignInPrompt) {
            await ensureSession();
            updateToast(toastId, {
              status: 'pending',
              description: 'Executing from your Doblo balance',
            });
          }

          const res = await authorizedFetch('/api/backend/api/trades/execute', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              thesisId: params.thesisId,
              action: params.action,
              userAddress: activeWallet,
              amountUsd: params.amountUsd,
              entryMode: params.entryMode,
              topic: params.topic,
              stance: params.stance,
              rawText: params.rawText ?? undefined,
              isPublic: params.isPublic,
              counterTake: params.counterTake ?? undefined,
              legs: params.legs,
            }),
          });

          const json = (await res.json().catch(() => ({}))) as Partial<ExecuteTradeResponse> & {
            error?: string;
          };
          if (!res.ok || !json.primarySignature) {
            throw new Error(json.error || `Trade execution failed (${res.status})`);
          }

          const finalThesisId = json.thesis?.id ?? params.thesisId ?? '';
          if (finalThesisId) {
            setSelectedThesisId(finalThesisId);
          }

          const partialRefund = json.partialRefundUsdc ?? 0;
          const successDesc =
            partialRefund > 0
              ? `${params.topic} · Refunded ${formatUsd(partialRefund)} for unfilled markets.`
              : params.topic;

          updateToast(toastId, {
            status: 'success',
            badge: badgeLabel,
            badgeTone,
            title: `Bet placed · ${formatUsd(params.amountUsd)}`,
            description: successDesc,
            txSig: json.primarySignature,
          });

          await Promise.all([refreshSnapshot(), refreshBalances()]);
          params.onConfirmed?.(finalThesisId, json.primarySignature);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Trade execution failed.';
          updateToast(toastId, {
            status: 'error',
            badge: badgeLabel,
            badgeTone,
            title: `Bet failed · ${params.topic}`,
            description: message,
            retryLabel: 'Retry',
            onRetry: () => submitBackgroundTradeRef.current(params),
          });
        } finally {
          release();
        }
      })();
    },
    [
      authorizedFetch,
      ensureSession,
      isDemoWallet,
      pushToast,
      refreshBalances,
      refreshSnapshot,
      reserveBalance,
      sessionToken,
      updateToast,
    ],
  );

  submitBackgroundTradeRef.current = submitBackgroundTrade;

  const submitBackgroundWithdrawRef = useRef<(amountUsd: number) => void>(() => undefined);

  const submitBackgroundWithdraw = useCallback(
    (amountUsd: number) => {
      const activeWallet = walletRef.current;
      if (!activeWallet) {
        setWalletDialogOpen(true);
        return;
      }

      const needsSignInPrompt = !sessionToken && !isDemoWallet;
      const release = reserveBalance(amountUsd);
      const toastId = pushToast({
        status: 'pending',
        badge: 'WALLET',
        badgeTone: 'sky',
        title: `Withdrawing ${formatUsd(amountUsd)}…`,
        description: needsSignInPrompt
          ? 'Approve sign-in in your wallet…'
          : 'Sending to your Solana wallet',
      });

      void (async () => {
        try {
          if (needsSignInPrompt) {
            await ensureSession();
            updateToast(toastId, {
              status: 'pending',
              description: 'Sending to your Solana wallet',
            });
          }

          const res = await authorizedFetch('/api/backend/api/wallet/withdraw', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ userAddress: activeWallet, amountUsd }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            error?: string;
            signature?: string;
            withdrawnUsdc?: number;
          };
          if (!res.ok) {
            throw new Error(json.error || `Withdrawal failed (${res.status})`);
          }

          updateToast(toastId, {
            status: 'success',
            badge: 'WALLET',
            badgeTone: 'sky',
            title: `Withdrew ${formatUsd(json.withdrawnUsdc ?? amountUsd)}`,
            description: 'Sent to your Solana wallet.',
            txSig: json.signature ?? null,
          });
          await refreshBalances();
        } catch (err) {
          updateToast(toastId, {
            status: 'error',
            badge: 'WALLET',
            badgeTone: 'sky',
            title: `Withdrawal failed · ${formatUsd(amountUsd)}`,
            description: err instanceof Error ? err.message : 'Withdrawal failed.',
            retryLabel: 'Retry',
            onRetry: () => submitBackgroundWithdrawRef.current(amountUsd),
          });
        } finally {
          release();
        }
      })();
    },
    [
      authorizedFetch,
      ensureSession,
      isDemoWallet,
      pushToast,
      refreshBalances,
      reserveBalance,
      sessionToken,
      updateToast,
    ],
  );

  submitBackgroundWithdrawRef.current = submitBackgroundWithdraw;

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
      onchainUsdcBalance,
      depositBalance,
      pendingReservedUsd,
      lockedBalance,
      vaultAddress,
      walletTransactions,
      sessionAuthenticated: Boolean(sessionToken),
      ensureSession,
      authorizedFetch,
      isLoadingBalances,
      refreshBalances,
      reserveBalance,
      toasts,
      pushToast,
      updateToast,
      dismissToast,
      submitBackgroundTrade,
      submitBackgroundWithdraw,
      isFundingWallet,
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
      isDemoWallet,
      walletDevnetStatus,
      sendDevnetTransaction,
      walletDialogOpen,
      solBalance,
      onchainUsdcBalance,
      depositBalance,
      pendingReservedUsd,
      lockedBalance,
      vaultAddress,
      walletTransactions,
      sessionToken,
      ensureSession,
      authorizedFetch,
      isLoadingBalances,
      refreshBalances,
      reserveBalance,
      toasts,
      pushToast,
      updateToast,
      dismissToast,
      submitBackgroundTrade,
      submitBackgroundWithdraw,
      isFundingWallet,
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
