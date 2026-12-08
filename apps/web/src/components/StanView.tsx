'use client';

import type {
  PrepareStanClaimResponse,
  PrepareStanExitResponse,
  StanFeeEventRecord,
  StanPositionRecord,
  StanRotationRecord,
  StanTopicPreviewResponse,
  StanTopicSummary,
} from '@doomorbloom/shared';
import { PROTOCOL_MAX_STAN_USD, PROTOCOL_MIN_STAN_USD } from '@doomorbloom/shared';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Coins,
  Crown,
  HeartHandshake,
  Loader2,
  LogOut,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAppState } from '@/components/AppContext';
import { TopicCombobox } from '@/components/TopicCombobox';
import { UsdcAmountInput } from '@/components/UsdcAmountInput';
import {
  formatCents,
  formatTimeAgo,
  formatUsd,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';

type StanTab = 'leaderboard' | 'fees' | 'rotations';

interface EnrichedWalletStanPosition extends StanPositionRecord {
  liveValueUsdc: number;
  ifYesWinsUsdc: number;
  ifNoWinsUsdc: number;
  poolSharePct: number;
  yesPrice: number;
  secondsLeft: number;
  resolved: boolean;
}

interface StanOverviewPayload {
  seedFeeUsdc: number;
  positions: StanPositionRecord[];
  walletPositions: EnrichedWalletStanPosition[];
  topicSummaries: StanTopicSummary[];
  recentFeeEvents: StanFeeEventRecord[];
  recentRotations: StanRotationRecord[];
}

export function StanView() {
  const searchParams = useSearchParams();
  const initialTopicParam = searchParams.get('topic')?.trim() ?? '';

  const stakeInputId = useId();
  const tabPrefix = useId();
  const topicInputRef = useRef<HTMLInputElement | null>(null);

  const {
    adminMode,
    walletAddress,
    isDemoWallet,
    sessionAuthenticated,
    ensureSession,
    authorizedFetch,
    setWalletDialogOpen,
    depositBalance,
    reserveBalance,
    pushToast,
    updateToast,
    refreshBalances,
    refreshSnapshot,
    topics,
    topTopics,
    topicsFeed,
    isLoadingTopics,
    isRefreshingTopics,
    refreshTopics,
  } = useAppState();

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [topic, setTopic] = useState(initialTopicParam);
  const [topicTouched, setTopicTouched] = useState(false);
  const [amountInput, setAmountInput] = useState('10');
  const [stakeTouched, setStakeTouched] = useState(false);

  const [overview, setOverview] = useState<StanOverviewPayload | null>(null);
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);

  const [preview, setPreview] = useState<StanTopicPreviewResponse | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [isRotatingCheck, setIsRotatingCheck] = useState(false);
  const [busyTopicKeys, setBusyTopicKeys] = useState<Set<string>>(() => new Set());
  const [selectedLeaderboardTopic, setSelectedLeaderboardTopic] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<StanTab>('leaderboard');

  const markTopicBusy = useCallback((key: string, busy: boolean) => {
    if (!mountedRef.current) return;
    setBusyTopicKeys((prev) => {
      const next = new Set(prev);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const parsedAmount = Number(amountInput);
  const topicTrimmed = topic.trim();
  const topicInvalid = topicTouched && topicTrimmed.length < 2;
  const stakeInvalid =
    stakeTouched &&
    (!Number.isFinite(parsedAmount) ||
      parsedAmount < PROTOCOL_MIN_STAN_USD ||
      parsedAmount > PROTOCOL_MAX_STAN_USD);

  const insufficientBalance =
    walletAddress !== null &&
    depositBalance !== null &&
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    depositBalance < parsedAmount + (preview?.seedFeeUsdc ?? 0);

  const fetchOverview = useCallback(async () => {
    try {
      const qs = walletAddress ? `?wallet=${encodeURIComponent(walletAddress)}` : '';
      const res = await fetch(`/api/backend/api/stan${qs}`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as StanOverviewPayload;
      setOverview(json);
    } catch {
      // Keep previous overview on transient failure
    } finally {
      setIsLoadingOverview(false);
    }
  }, [walletAddress]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const runPreview = useCallback(
    async (targetTopic: string, targetAmount: number) => {
      const clean = targetTopic.trim();
      if (clean.length < 2) return;
      const safeAmt =
        Number.isFinite(targetAmount) &&
        targetAmount >= PROTOCOL_MIN_STAN_USD &&
        targetAmount <= PROTOCOL_MAX_STAN_USD
          ? targetAmount
          : 10;

      setIsPreviewing(true);
      setPreviewError(null);
      try {
        const res = await fetch('/api/backend/api/stan/preview', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ topic: clean, amountUsd: safeAmt }),
        });
        const json = (await res.json().catch(() => ({}))) as StanTopicPreviewResponse & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `Preview failed (${res.status})`);
        }
        setPreview(json);
      } catch (err) {
        setPreviewError(err instanceof Error ? err.message : 'Could not preview topic.');
        setPreview(null);
      } finally {
        setIsPreviewing(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (initialTopicParam.length >= 2) {
      setTopic(initialTopicParam);
      void runPreview(initialTopicParam, 10);
    }
  }, [initialTopicParam, runPreview]);

  const runStanDeposit = useCallback(
    (targetTopic: string, amountUsd: number, seedFeeUsdc: number) => {
      if (!walletAddress) {
        setWalletDialogOpen(true);
        return;
      }

      const needsSignInPrompt = !sessionAuthenticated && !isDemoWallet;
      const release = reserveBalance(amountUsd + seedFeeUsdc);
      const toastId = pushToast({
        status: 'pending',
        badge: 'STAN',
        badgeTone: 'pink',
        title: `Backing ${targetTopic} · ${formatUsd(amountUsd)}…`,
        description: needsSignInPrompt
          ? 'Approve sign-in in your wallet…'
          : 'Allocating from your Doblo balance',
      });

      void (async () => {
        try {
          if (needsSignInPrompt) {
            await ensureSession();
            updateToast(toastId, {
              status: 'pending',
              description: 'Allocating from your Doblo balance',
            });
          }

          const res = await authorizedFetch('/api/backend/api/stan/deposit', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              topic: targetTopic,
              userAddress: walletAddress,
              amountUsd,
            }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            error?: string;
            vaultTxSigs?: string[];
          };
          if (!res.ok) {
            throw new Error(json.error || `Stan deposit failed (${res.status})`);
          }

          updateToast(toastId, {
            status: 'success',
            badge: 'STAN',
            badgeTone: 'pink',
            title: `Now backing ${targetTopic}`,
            description: `${formatUsd(amountUsd)} allocated · earning 1% fees on every trade.`,
            txSig: json.vaultTxSigs?.[0] ?? null,
          });

          const refreshes: Promise<unknown>[] = [refreshSnapshot(), refreshBalances()];
          if (mountedRef.current) {
            refreshes.push(fetchOverview(), runPreview(targetTopic, amountUsd));
          }
          await Promise.all(refreshes);
        } catch (err) {
          updateToast(toastId, {
            status: 'error',
            badge: 'STAN',
            badgeTone: 'pink',
            title: `Could not back ${targetTopic}`,
            description: err instanceof Error ? err.message : 'Deposit failed.',
            retryLabel: 'Retry',
            onRetry: () => runStanDeposit(targetTopic, amountUsd, seedFeeUsdc),
          });
        } finally {
          release();
        }
      })();
    },
    [
      authorizedFetch,
      ensureSession,
      fetchOverview,
      isDemoWallet,
      pushToast,
      refreshBalances,
      refreshSnapshot,
      reserveBalance,
      runPreview,
      sessionAuthenticated,
      setWalletDialogOpen,
      updateToast,
      walletAddress,
    ],
  );

  const handleStanSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTopicTouched(true);
    setStakeTouched(true);

    if (topicTrimmed.length < 2) {
      topicInputRef.current?.focus();
      return;
    }
    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount < PROTOCOL_MIN_STAN_USD ||
      parsedAmount > PROTOCOL_MAX_STAN_USD
    ) {
      document.getElementById(stakeInputId)?.focus();
      return;
    }
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }
    if (insufficientBalance) return;

    runStanDeposit(topicTrimmed, parsedAmount, preview?.seedFeeUsdc ?? 0);
  };

  const handleClaimFees = (targetTopic: string) => {
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }
    const key = `claim:${targetTopic}`;
    markTopicBusy(key, true);

    const toastId = pushToast({
      status: 'pending',
      badge: 'STAN',
      badgeTone: 'bloom',
      title: `Claiming fees · ${targetTopic}…`,
      description: 'Checking accrued fees',
    });

    void (async () => {
      try {
        const prepRes = await fetch('/api/backend/api/stan/claim/prepare', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ topic: targetTopic, userAddress: walletAddress }),
        });
        const prepared = (await prepRes.json().catch(() => ({}))) as PrepareStanClaimResponse & {
          error?: string;
        };
        if (!prepRes.ok) {
          throw new Error(prepared.error || `Claim prepare failed (${prepRes.status})`);
        }

        if (prepared.claimableFeeUsdc < 0.0001) {
          updateToast(toastId, {
            status: 'success',
            badge: 'STAN',
            badgeTone: 'neutral',
            title: `No claimable fees yet`,
            description: targetTopic,
          });
          return;
        }

        const needsSignInPrompt = !sessionAuthenticated && !isDemoWallet;
        if (needsSignInPrompt) {
          updateToast(toastId, {
            status: 'pending',
            description: 'Approve sign-in in your wallet…',
          });
          await ensureSession();
        }

        updateToast(toastId, {
          status: 'pending',
          description: `Adding ${formatUsd(prepared.claimableFeeUsdc)} to your balance…`,
        });

        const confRes = await authorizedFetch('/api/backend/api/stan/claim/confirm', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            topic: targetTopic,
            userAddress: walletAddress,
            positionIds: prepared.positionIds,
          }),
        });
        const confirmed = (await confRes.json().catch(() => ({}))) as {
          error?: string;
          claimedFeeUsdc?: number;
          feeTxSig?: string | null;
        };
        if (!confRes.ok) {
          throw new Error(confirmed.error || `Claim failed (${confRes.status})`);
        }

        updateToast(toastId, {
          status: 'success',
          badge: 'STAN',
          badgeTone: 'bloom',
          title: `Claimed ${formatUsd(confirmed.claimedFeeUsdc ?? 0)} in fees`,
          description: `${targetTopic} · added to your Doblo balance.`,
          txSig: confirmed.feeTxSig ?? null,
        });

        const refreshes: Promise<unknown>[] = [refreshSnapshot(), refreshBalances()];
        if (mountedRef.current) refreshes.push(fetchOverview());
        await Promise.all(refreshes);
      } catch (err) {
        updateToast(toastId, {
          status: 'error',
          badge: 'STAN',
          badgeTone: 'bloom',
          title: `Fee claim failed · ${targetTopic}`,
          description: err instanceof Error ? err.message : 'Claim failed.',
          retryLabel: 'Retry',
          onRetry: () => handleClaimFees(targetTopic),
        });
      } finally {
        markTopicBusy(key, false);
      }
    })();
  };

  const handleExitToUsdc = (targetTopic: string) => {
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }
    const key = `exit:${targetTopic}`;
    markTopicBusy(key, true);

    const toastId = pushToast({
      status: 'pending',
      badge: 'STAN',
      badgeTone: 'pink',
      title: `Exiting ${targetTopic}…`,
      description: 'Preparing withdrawal to Doblo balance',
    });

    void (async () => {
      try {
        const prepRes = await fetch('/api/backend/api/stan/exit/prepare', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ topic: targetTopic, userAddress: walletAddress }),
        });
        const prepared = (await prepRes.json().catch(() => ({}))) as PrepareStanExitResponse & {
          error?: string;
        };
        if (!prepRes.ok) {
          throw new Error(prepared.error || `Exit prepare failed (${prepRes.status})`);
        }

        const needsSignInPrompt = !sessionAuthenticated && !isDemoWallet;
        if (needsSignInPrompt) {
          updateToast(toastId, {
            status: 'pending',
            description: 'Approve sign-in in your wallet…',
          });
          await ensureSession();
        }

        updateToast(toastId, {
          status: 'pending',
          description: `Withdrawing ~${formatUsd(prepared.estimatedUsdcOut)}…`,
        });

        const confRes = await authorizedFetch('/api/backend/api/stan/exit/confirm', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            userAddress: walletAddress,
            topic: targetTopic,
            positionIds: prepared.positionIds,
          }),
        });
        const confirmed = (await confRes.json().catch(() => ({}))) as {
          error?: string;
          exitedUsdc?: number;
          paidFeeUsdc?: number;
          payoutTxSig?: string | null;
        };
        if (!confRes.ok) {
          throw new Error(confirmed.error || `Exit failed (${confRes.status})`);
        }

        updateToast(toastId, {
          status: 'success',
          badge: 'STAN',
          badgeTone: 'pink',
          title: `Withdrew ${formatUsd(confirmed.exitedUsdc ?? 0)}`,
          description: `${targetTopic}${
            (confirmed.paidFeeUsdc ?? 0) > 0
              ? ` + ${formatUsd(confirmed.paidFeeUsdc ?? 0)} fees`
              : ''
          } · added to your Doblo balance.`,
          txSig: confirmed.payoutTxSig ?? null,
        });

        const refreshes: Promise<unknown>[] = [refreshSnapshot(), refreshBalances()];
        if (mountedRef.current) refreshes.push(fetchOverview());
        await Promise.all(refreshes);
      } catch (err) {
        updateToast(toastId, {
          status: 'error',
          badge: 'STAN',
          badgeTone: 'pink',
          title: `Exit failed · ${targetTopic}`,
          description: err instanceof Error ? err.message : 'Exit failed.',
          retryLabel: 'Retry',
          onRetry: () => handleExitToUsdc(targetTopic),
        });
      } finally {
        markTopicBusy(key, false);
      }
    })();
  };

  const handleRunRotationCheck = () => {
    setIsRotatingCheck(true);
    const toastId = pushToast({
      status: 'pending',
      badge: 'STAN',
      badgeTone: 'solar',
      title: 'Checking markets to rebalance…',
    });

    void (async () => {
      try {
        const res = await fetch('/api/backend/api/stan/rotate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(walletAddress ? { userAddress: walletAddress } : {}),
        });
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          checkedPositions?: number;
          rotatedGroups?: number;
          rotatedUsdc?: number;
        };
        if (!res.ok) {
          throw new Error(json.error || `Rebalance check failed (${res.status})`);
        }

        updateToast(toastId, {
          status: 'success',
          badge: 'STAN',
          badgeTone: 'solar',
          title:
            (json.rotatedGroups ?? 0) > 0
              ? `Rebalanced ${json.rotatedGroups} market(s)`
              : 'Positions up to date',
          description:
            (json.rotatedGroups ?? 0) > 0
              ? `Moved ${formatUsd(json.rotatedUsdc ?? 0)} into fresh markets.`
              : `Checked ${json.checkedPositions ?? 0} active positions.`,
        });

        const refreshes: Promise<unknown>[] = [refreshSnapshot()];
        if (mountedRef.current) refreshes.push(fetchOverview());
        await Promise.all(refreshes);
      } catch (err) {
        updateToast(toastId, {
          status: 'error',
          badge: 'STAN',
          badgeTone: 'solar',
          title: 'Rebalance check failed',
          description: err instanceof Error ? err.message : 'Rebalance check failed.',
          retryLabel: 'Retry',
          onRetry: () => handleRunRotationCheck(),
        });
      } finally {
        if (mountedRef.current) setIsRotatingCheck(false);
      }
    })();
  };

  const walletTopicGroups = useMemo(() => {
    const groups = new Map<
      string,
      {
        topic: string;
        positions: EnrichedWalletStanPosition[];
        depositedUsdc: number;
        liveValueUsdc: number;
        ifYesWinsUsdc: number;
        ifNoWinsUsdc: number;
        accruedFeeUsdc: number;
        claimableFeeUsdc: number;
        rotationCount: number;
        isSeeder: boolean;
      }
    >();

    for (const p of overview?.walletPositions ?? []) {
      if (p.status !== 'ACTIVE') continue;
      const key = p.topic.trim().toLowerCase();
      let g = groups.get(key);
      if (!g) {
        g = {
          topic: p.topic,
          positions: [],
          depositedUsdc: 0,
          liveValueUsdc: 0,
          ifYesWinsUsdc: 0,
          ifNoWinsUsdc: 0,
          accruedFeeUsdc: 0,
          claimableFeeUsdc: 0,
          rotationCount: 0,
          isSeeder: false,
        };
        groups.set(key, g);
      }
      g.positions.push(p);
      g.depositedUsdc += Number(p.deposited_usdc ?? 0);
      g.liveValueUsdc += Number(p.liveValueUsdc ?? 0);
      g.ifYesWinsUsdc += Number(p.ifYesWinsUsdc ?? 0);
      g.ifNoWinsUsdc += Number(p.ifNoWinsUsdc ?? 0);
      g.accruedFeeUsdc += Number(p.accrued_fee_usdc ?? 0);
      g.claimableFeeUsdc += Math.max(
        0,
        Number(p.accrued_fee_usdc ?? 0) - Number(p.claimed_fee_usdc ?? 0),
      );
      g.rotationCount = Math.max(g.rotationCount, Number(p.rotation_count ?? 0));
      g.isSeeder = g.isSeeder || p.is_seeder;
    }

    return Array.from(groups.values());
  }, [overview?.walletPositions]);

  const exitedWalletPositions = useMemo(
    () => (overview?.walletPositions ?? []).filter((p) => p.status === 'EXITED'),
    [overview?.walletPositions],
  );

  const visibleTopicSummaries = useMemo(() => {
    const list = overview?.topicSummaries ?? [];
    if (selectedLeaderboardTopic === 'all') return list;
    return list.filter(
      (s) => s.topic.trim().toLowerCase() === selectedLeaderboardTopic.toLowerCase(),
    );
  }, [overview?.topicSummaries, selectedLeaderboardTopic]);

  return (
    <div className="nb-enter space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          <span className="nb-sticker-word mr-1.5 -rotate-1 bg-[var(--pink)] text-[var(--ink)]">
            Stan
          </span>
          <span>a topic</span>
        </h1>
        <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)]">
          Back a topic and earn 1% fees on every trade.
        </p>
      </div>

      {/* Main 2-column Composer + Your Positions */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Back a Topic */}
        <section
          aria-label="Back a topic"
          className="nb-card flex flex-col justify-between bg-[var(--surface)] p-5 lg:col-span-6"
        >
          <form onSubmit={handleStanSubmit} noValidate className="space-y-4">
            <TopicCombobox
              value={topic}
              onChange={(next, fromSelection) => {
                setTopic(next);
                if (fromSelection && next.trim().length >= 2) {
                  void runPreview(next, parsedAmount);
                }
              }}
              onBlurValidation={() => setTopicTouched(true)}
              invalid={topicInvalid}
              topics={topics}
              topTopics={topTopics}
              updatedAt={topicsFeed?.updatedAt}
              source={topicsFeed?.source}
              isLoading={isLoadingTopics}
              isRefreshing={isRefreshingTopics}
              onRefresh={() => void refreshTopics(true)}
              inputRef={topicInputRef}
            />

            <UsdcAmountInput
              id={stakeInputId}
              value={amountInput}
              onChange={(next) => {
                setAmountInput(next);
              }}
              onBlur={() => setStakeTouched(true)}
              minUsd={PROTOCOL_MIN_STAN_USD}
              maxUsd={PROTOCOL_MAX_STAN_USD}
              balance={depositBalance}
              walletConnected={Boolean(walletAddress)}
              invalid={stakeInvalid}
              accentColor="var(--pink)"
              insufficientBalance={insufficientBalance}
            />

            {walletAddress && insufficientBalance && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[var(--border)] bg-[var(--solar-soft)] px-3 py-2 text-xs font-bold">
                <span>Top up your Doblo balance to back this topic.</span>
                <button
                  type="button"
                  onClick={() => setWalletDialogOpen(true)}
                  className="nb-pill-chip bg-[var(--surface)] px-3 text-[11px] font-extrabold hover:bg-[var(--bloom)]"
                >
                  Deposit / Top Up
                </button>
              </div>
            )}

            {previewError && (
              <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[var(--tone-negative)]">
                {previewError}
              </div>
            )}

            {preview && (
              <div className="nb-ledger">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--pink-soft)]/55 px-3 py-2 text-xs font-extrabold">
                  <span>
                    {preview.topic} · {preview.pools.length}{' '}
                    {preview.pools.length === 1 ? 'market' : 'markets'}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums">
                    ~{preview.avgEstimatedPoolSharePct.toFixed(1)}% share
                    {preview.poolsToCreate > 0 && preview.seedFeeUsdc > 0
                      ? ` · ${formatUsd(preview.seedFeeUsdc)} setup fee`
                      : ''}
                  </span>
                </div>

                <ul>
                  {preview.pools.map((pool) => (
                    <li
                      key={pool.conditionId}
                      className="nb-ledger-row flex items-center justify-between gap-2 bg-[var(--surface)]/75 px-3 py-2 text-xs"
                    >
                      <span className="min-w-0 flex-1 truncate font-bold">{pool.question}</span>
                      <span className="shrink-0 font-mono text-[11px] font-extrabold tabular-nums">
                        {formatCents(pool.yesPrice)} · {formatUsd(pool.allocatedUsdc)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <details className="nb-details rounded-xl border border-[var(--border-medium)] bg-[var(--surface-muted)]/45 px-3 py-2 text-xs">
              <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                <ChevronRight
                  className="nb-details-chevron h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>How it works</span>
              </summary>
              <p className="mt-1.5 font-medium text-[var(--ink-muted)]">
                Your USDC spreads across active markets in this topic, earns 1% on every trade, and moves into new markets automatically when old ones end.
              </p>
            </details>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={topicTrimmed.length < 2 || isPreviewing}
                onClick={() => void runPreview(topicTrimmed, parsedAmount)}
                className="nb-btn bg-[var(--surface-muted)] px-4 py-3 text-xs font-extrabold hover:bg-[var(--solar)] disabled:opacity-50"
              >
                {isPreviewing && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                Preview
              </button>

              <button
                type="submit"
                disabled={Boolean(walletAddress) && insufficientBalance}
                className="nb-btn flex-1 bg-[var(--pink)] py-3 text-sm font-extrabold hover:bg-[var(--solar)] disabled:opacity-55"
              >
                {!walletAddress ? (
                  <>
                    <Wallet className="h-4 w-4" aria-hidden="true" />
                    <span>Connect Wallet</span>
                  </>
                ) : (
                  <>
                    <HeartHandshake className="h-4 w-4" aria-hidden="true" />
                    <span>
                      Back {topicTrimmed || 'Topic'} ·{' '}
                      {formatUsd(Number.isFinite(parsedAmount) ? parsedAmount : 10)}
                    </span>
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Right: Your Positions */}
        <section
          aria-label="Your positions"
          className="nb-card flex flex-col bg-[var(--surface)] p-5 lg:col-span-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-base font-extrabold tracking-tight sm:text-lg">
                Your Positions
              </h2>
              <span className="nb-badge bg-[var(--sky-soft)] font-mono">
                {walletTopicGroups.length}
              </span>
            </div>

            {walletTopicGroups.length > 0 && (
              <button
                type="button"
                disabled={isRotatingCheck}
                onClick={handleRunRotationCheck}
                className="nb-pill-chip bg-[var(--lilac-soft)] px-3 text-xs font-extrabold hover:bg-[var(--lilac)] disabled:opacity-50"
                title="Check for expiring markets to rebalance"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isRotatingCheck ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Rebalance
              </button>
            )}
          </div>

          {!walletAddress ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[var(--border-medium)] bg-[var(--surface-muted)]/35 p-6 text-center">
              <p className="text-sm font-bold text-[var(--ink-muted)]">
                Connect your wallet to manage positions and claim fees.
              </p>
              <button
                type="button"
                onClick={() => setWalletDialogOpen(true)}
                className="nb-btn bg-[var(--pink)] px-4 py-2 text-xs"
              >
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                Connect Wallet
              </button>
            </div>
          ) : isLoadingOverview ? (
            <div className="flex flex-1 items-center justify-center py-12 text-xs font-bold text-[var(--ink-muted)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              Loading…
            </div>
          ) : walletTopicGroups.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-[var(--border-medium)] bg-[var(--surface-muted)]/35 p-6 text-center">
              <p className="text-sm font-extrabold">No active positions</p>
              <p className="text-xs font-medium text-[var(--ink-muted)]">
                Pick a topic to start earning 1% fees.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {walletTopicGroups.map((group) => {
                const claimBusy = busyTopicKeys.has(`claim:${group.topic}`);
                const exitBusy = busyTopicKeys.has(`exit:${group.topic}`);
                const topicBusy = claimBusy || exitBusy;

                return (
                  <li
                    key={group.topic}
                    className="rounded-2xl border border-[var(--border-medium)] bg-[var(--surface-muted)]/35 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-base font-extrabold">{group.topic}</span>
                        {group.isSeeder && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--solar)] px-2 py-0.5 font-mono text-[10px] font-extrabold">
                            <Crown className="h-3 w-3" aria-hidden="true" />
                            First backer
                          </span>
                        )}
                        {group.rotationCount > 0 && (
                          <span className="rounded-full border border-[var(--border-medium)] bg-[var(--bloom-soft)] px-2 py-0.5 font-mono text-[10px] font-extrabold">
                            ↻ {group.rotationCount}x
                          </span>
                        )}
                      </div>

                      <div className="text-right font-mono">
                        <div className="text-sm font-extrabold tabular-nums">
                          {formatUsd(group.liveValueUsdc)}
                        </div>
                        <div className="text-[10px] font-bold text-[var(--ink-muted)]">
                          Deposited {formatUsd(group.depositedUsdc)}
                        </div>
                      </div>
                    </div>

                    <div className="nb-metric-strip mt-3 grid grid-cols-3 divide-x divide-[#141414]/12 bg-[var(--surface)] p-2.5 font-mono text-xs">
                      <div className="pe-2">
                        <div className="text-[10px] font-bold text-[var(--ink-muted)]">
                          Fees
                        </div>
                        <div className="font-extrabold text-[var(--tone-positive)] tabular-nums">
                          {formatUsd(group.accruedFeeUsdc)}
                        </div>
                      </div>
                      <div className="px-2">
                        <div className="text-[10px] font-bold text-[var(--ink-muted)]">
                          If YES
                        </div>
                        <div className="font-extrabold tabular-nums">
                          {formatUsd(group.ifYesWinsUsdc)}
                        </div>
                      </div>
                      <div className="ps-2">
                        <div className="text-[10px] font-bold text-[var(--ink-muted)]">
                          If NO
                        </div>
                        <div className="font-extrabold tabular-nums">
                          {formatUsd(group.ifNoWinsUsdc)}
                        </div>
                      </div>
                    </div>

                    <details className="nb-details mt-2.5 text-xs">
                      <summary className="flex cursor-pointer items-center gap-1 font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                        <ChevronRight
                          className="nb-details-chevron h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          {group.positions.length}{' '}
                          {group.positions.length === 1 ? 'market' : 'markets'}
                        </span>
                      </summary>
                      <ul className="mt-1.5 space-y-1">
                        {group.positions.map((pos) => (
                          <li
                            key={pos.id}
                            className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--ink-muted)]"
                          >
                            <span className="truncate">{pos.question}</span>
                            <span className="shrink-0 font-mono font-bold text-[var(--ink)]">
                              {pos.poolSharePct.toFixed(1)}% · {formatCents(pos.yesPrice)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={topicBusy}
                        onClick={() => handleClaimFees(group.topic)}
                        className="nb-btn flex-1 bg-[var(--bloom)] py-2 text-xs font-extrabold disabled:opacity-50"
                      >
                        {claimBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Claim {formatUsd(group.claimableFeeUsdc)}
                      </button>

                      <button
                        type="button"
                        disabled={topicBusy}
                        onClick={() => handleExitToUsdc(group.topic)}
                        className="nb-btn flex-1 bg-[var(--pink)] py-2 text-xs font-extrabold hover:bg-[var(--doom-soft)] disabled:opacity-50"
                      >
                        {exitBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Exit
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {exitedWalletPositions.length > 0 && (
            <details className="nb-details mt-4 border-t-2 border-dashed border-[var(--border-subtle)] pt-3 text-xs">
              <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                <ChevronRight
                  className="nb-details-chevron h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>Past exits ({exitedWalletPositions.length})</span>
              </summary>
              <div className="mt-2 space-y-1">
                {exitedWalletPositions.slice(0, 6).map((pos) => (
                  <div
                    key={pos.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-muted)]/60 px-2.5 py-1.5 text-[11px] font-semibold"
                  >
                    <span className="truncate">
                      <strong>{pos.topic}</strong> · {pos.question}
                    </span>
                    <span className="shrink-0 font-mono font-bold">
                      {formatUsd(pos.exited_usdc ?? 0)}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>
      </div>

      {/* Unified Tabbed Activity Section */}
      <section aria-label="Topic activity" className="nb-card bg-[var(--surface)] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Stan activity" className="nb-tab-rail">
            {(
              [
                { id: 'leaderboard', label: 'Leaderboard' },
                { id: 'fees', label: 'Fees' },
                { id: 'rotations', label: 'Auto-moves' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                id={`${tabPrefix}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls={`${tabPrefix}-panel-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className="nb-tab"
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'leaderboard' && (overview?.topicSummaries.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedLeaderboardTopic('all')}
                className={`nb-pill-chip px-2.5 py-1 text-[11px] ${
                  selectedLeaderboardTopic === 'all'
                    ? 'bg-[var(--pink)]'
                    : 'bg-[var(--surface-muted)]'
                }`}
              >
                All
              </button>
              {overview?.topicSummaries.slice(0, 5).map((ts) => (
                <button
                  key={ts.topic}
                  type="button"
                  onClick={() => setSelectedLeaderboardTopic(ts.topic)}
                  className={`nb-pill-chip px-2.5 py-1 text-[11px] ${
                    selectedLeaderboardTopic.toLowerCase() === ts.topic.toLowerCase()
                      ? 'bg-[var(--pink)]'
                      : 'bg-[var(--surface-muted)]'
                  }`}
                >
                  {ts.topic}
                </button>
              ))}
            </div>
          )}
        </div>

        {activeTab === 'leaderboard' && (
          <div
            role="tabpanel"
            id={`${tabPrefix}-panel-leaderboard`}
            aria-labelledby={`${tabPrefix}-tab-leaderboard`}
          >
            {visibleTopicSummaries.length === 0 ? (
              <p className="rounded-2xl border-2 border-dashed border-[var(--border-medium)] bg-[var(--surface-muted)]/35 p-6 text-center text-xs font-bold text-[var(--ink-muted)]">
                No topic backers yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {visibleTopicSummaries.map((ts) => (
                  <div
                    key={ts.topic}
                    className="nb-ledger"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-muted)]/60 px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setTopic(ts.topic);
                            void runPreview(ts.topic, parsedAmount);
                          }}
                          className="cursor-pointer rounded-full border border-[var(--border)] bg-[var(--pink)] px-2.5 py-0.5 text-xs font-extrabold transition-colors hover:bg-[var(--solar)]"
                        >
                          {ts.topic}
                        </button>
                        <span className="font-mono text-[11px] font-bold text-[var(--ink-muted)]">
                          {ts.stanCount} {ts.stanCount === 1 ? 'backer' : 'backers'}
                        </span>
                      </div>
                      <div className="font-mono text-xs font-extrabold tabular-nums">
                        {formatUsd(ts.totalDepositedUsdc)} ·{' '}
                        <span className="text-[var(--tone-positive)]">{formatUsd(ts.totalFeesUsdc)} fees</span>
                      </div>
                    </div>

                    <div>
                      {ts.leaderboard.slice(0, 5).map((entry, idx) => (
                        <div
                          key={`${ts.topic}-${entry.walletAddress}`}
                          className="nb-ledger-row flex items-center justify-between gap-2 bg-[var(--surface)]/75 px-3.5 py-2.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border-medium)] bg-[var(--solar-soft)] font-mono text-[10px] font-extrabold">
                              {idx + 1}
                            </span>
                            <span className="font-mono font-bold">
                              {truncateAddress(entry.walletAddress, 4, 4)}
                            </span>
                            {entry.isSeeder && (
                              <span className="rounded-full border border-[var(--border-medium)] bg-[var(--solar)] px-1.5 py-0.5 font-mono text-[9px] font-extrabold">
                                First backer
                              </span>
                            )}
                          </div>
                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <span className="font-extrabold">{formatUsd(entry.depositedUsdc)}</span>
                            <span className="ml-2 text-[10px] font-extrabold text-[var(--tone-positive)]">
                              +{formatUsd(entry.accruedFeeUsdc)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'fees' && (
          <div
            role="tabpanel"
            id={`${tabPrefix}-panel-fees`}
            aria-labelledby={`${tabPrefix}-tab-fees`}
          >
            {(overview?.recentFeeEvents.length ?? 0) === 0 ? (
              <p className="rounded-2xl border-2 border-dashed border-[var(--border-medium)] bg-[var(--surface-muted)]/35 p-6 text-center text-xs font-bold text-[var(--ink-muted)]">
                No fee payouts yet.
              </p>
            ) : (
              <ul className="nb-ledger">
                {overview?.recentFeeEvents.slice(0, 10).map((ev) => (
                  <li
                    key={ev.id}
                    className="nb-ledger-row flex items-center justify-between gap-2 bg-[var(--surface)]/75 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-[var(--border-medium)] bg-[var(--solar-soft)] px-1.5 py-0.5 font-mono text-[9px] font-extrabold">
                        {ev.trade_action}
                      </span>
                      {ev.topic && <span className="font-extrabold">{ev.topic}</span>}
                      <span className="text-[11px] font-semibold text-[var(--ink-muted)] tabular-nums">
                        {formatUsd(ev.swap_volume_usdc)} vol · {formatTimeAgo(ev.created_at)}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                      <span className="font-extrabold text-[var(--tone-positive)]">
                        +{formatUsd(ev.distributed_to_stans_usdc)}
                      </span>
                      {adminMode && (
                        <a
                          href={solanaExplorerTxUrl(ev.trade_tx_sig)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="View transaction"
                          className="inline-flex items-center text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {activeTab === 'rotations' && (
          <div
            role="tabpanel"
            id={`${tabPrefix}-panel-rotations`}
            aria-labelledby={`${tabPrefix}-tab-rotations`}
          >
            {(overview?.recentRotations.length ?? 0) === 0 ? (
              <p className="rounded-2xl border-2 border-dashed border-[var(--border-medium)] bg-[var(--surface-muted)]/35 p-6 text-center text-xs font-bold text-[var(--ink-muted)]">
                No automatic moves yet.
              </p>
            ) : (
              <ul className="nb-ledger">
                {overview?.recentRotations.slice(0, 10).map((rot) => (
                  <li
                    key={rot.id}
                    className="nb-ledger-row bg-[var(--surface)]/75 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-[var(--border-medium)] bg-[var(--pink-soft)] px-2 py-0.5 text-[10px] font-extrabold">
                          {rot.topic}
                        </span>
                        <span className="font-mono text-[10px] font-bold text-[var(--ink-muted)]">
                          {truncateAddress(rot.wallet_address, 4, 4)} · {formatTimeAgo(rot.created_at)}
                        </span>
                      </div>
                      <span className="font-mono font-extrabold text-[var(--tone-positive)] tabular-nums">
                        {formatUsd(rot.rotated_usdc)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] font-bold">
                      <span className="truncate text-[var(--ink-muted)]">{rot.from_question}</span>
                      <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{rot.to_question}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-semibold text-[var(--ink-muted)]">
                      <span>{rot.reason}</span>
                      {adminMode && rot.tx_sig && (
                        <a
                          href={solanaExplorerTxUrl(rot.tx_sig)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-0.5 font-mono font-bold text-[var(--ink)] underline"
                        >
                          Tx
                          <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
