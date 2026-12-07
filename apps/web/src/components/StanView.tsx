'use client';

import type {
  PrepareStanClaimResponse,
  PrepareStanDepositResponse,
  PrepareStanExitResponse,
  StanFeeEventRecord,
  StanPositionRecord,
  StanRotationRecord,
  StanTopicPreviewResponse,
  StanTopicSummary,
} from '@doomorbloom/shared';
import { PROTOCOL_MIN_STAN_USD } from '@doomorbloom/shared';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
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
import {
  formatCents,
  formatTimeAgo,
  formatUsd,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';
import { executePreparedVersionedTxs } from '@/lib/solana';

const STAN_PRESETS = [10, 25, 50, 100] as const;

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

  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();

  const {
    adminMode,
    walletAddress,
    setWalletDialogOpen,
    usdcBalance,
    isMintingFaucet,
    mintTestUsdc,
    refreshBalances,
    refreshSnapshot,
    topics,
    topTopics,
    topicsFeed,
    isLoadingTopics,
    isRefreshingTopics,
    refreshTopics,
  } = useAppState();

  const [topic, setTopic] = useState(initialTopicParam);
  const [topicTouched, setTopicTouched] = useState(false);
  const [amountInput, setAmountInput] = useState('25');
  const [stakeTouched, setStakeTouched] = useState(false);

  const [overview, setOverview] = useState<StanOverviewPayload | null>(null);
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);

  const [preview, setPreview] = useState<StanTopicPreviewResponse | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [isStaning, setIsStaning] = useState(false);
  const [isRotatingCheck, setIsRotatingCheck] = useState(false);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastTxSig, setLastTxSig] = useState<string | null>(null);

  const [busyTopicKey, setBusyTopicKey] = useState<string | null>(null);
  const [selectedLeaderboardTopic, setSelectedLeaderboardTopic] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<StanTab>('leaderboard');

  const parsedAmount = Number(amountInput);
  const topicTrimmed = topic.trim();
  const topicInvalid = topicTouched && topicTrimmed.length < 2;
  const stakeInvalid =
    stakeTouched &&
    (!Number.isFinite(parsedAmount) || parsedAmount < PROTOCOL_MIN_STAN_USD || parsedAmount > 50_000);

  const insufficientBalance =
    walletAddress !== null &&
    usdcBalance !== null &&
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    usdcBalance < parsedAmount + (preview?.seedFeeUsdc ?? 0);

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
        Number.isFinite(targetAmount) && targetAmount >= PROTOCOL_MIN_STAN_USD
          ? targetAmount
          : 25;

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
      void runPreview(initialTopicParam, 25);
    }
  }, [initialTopicParam, runPreview]);

  const handleStanSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTopicTouched(true);
    setStakeTouched(true);
    setActionError(null);
    setActionStatus(null);
    setLastTxSig(null);

    if (topicTrimmed.length < 2) {
      topicInputRef.current?.focus();
      return;
    }
    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount < PROTOCOL_MIN_STAN_USD ||
      parsedAmount > 50_000
    ) {
      document.getElementById(stakeInputId)?.focus();
      return;
    }
    if (!publicKey || !walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setIsStaning(true);
    try {
      setActionStatus('Preparing deposit…');
      const prepRes = await fetch('/api/backend/api/stan/deposit/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          topic: topicTrimmed,
          userAddress: walletAddress,
          amountUsd: parsedAmount,
        }),
      });
      const prepared = (await prepRes.json().catch(() => ({}))) as PrepareStanDepositResponse & {
        error?: string;
      };
      if (!prepRes.ok) {
        throw new Error(prepared.error || `Prepare failed (${prepRes.status})`);
      }

      setActionStatus('Confirm in wallet…');
      const { primarySignature } = await executePreparedVersionedTxs({
        connection,
        serializedTxs:
          prepared.serializedTxs.length > 0 ? prepared.serializedTxs : [prepared.serializedTx],
        sendTransaction: (tx, conn) => sendTransaction(tx, conn, { skipPreflight: false }),
      });

      setActionStatus('Adding liquidity…');
      const confRes = await fetch('/api/backend/api/stan/deposit/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          signature: primarySignature,
          userAddress: walletAddress,
          topic: prepared.topic,
          amountUsd: prepared.amountUsd,
          pools: prepared.pools,
        }),
      });
      const confirmed = (await confRes.json().catch(() => ({}))) as {
        error?: string;
        vaultTxSigs?: string[];
      };
      if (!confRes.ok) {
        throw new Error(confirmed.error || `Confirm failed (${confRes.status})`);
      }

      setLastTxSig(confirmed.vaultTxSigs?.[0] ?? primarySignature);
      setActionStatus(`Liquidity added for ${prepared.topic}.`);
      await Promise.all([
        fetchOverview(),
        refreshSnapshot(),
        refreshBalances(),
        runPreview(prepared.topic, parsedAmount),
      ]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Deposit failed.');
      setActionStatus(null);
    } finally {
      setIsStaning(false);
    }
  };

  const handleClaimFees = async (targetTopic: string) => {
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }
    const key = `claim:${targetTopic}`;
    setBusyTopicKey(key);
    setActionError(null);
    setActionStatus(null);
    setLastTxSig(null);

    try {
      setActionStatus(`Checking fees for ${targetTopic}…`);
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
        setActionStatus(`No claimable fees for ${targetTopic} yet.`);
        return;
      }

      setActionStatus(`Sending ${formatUsd(prepared.claimableFeeUsdc)}…`);
      const confRes = await fetch('/api/backend/api/stan/claim/confirm', {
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

      setLastTxSig(confirmed.feeTxSig ?? null);
      setActionStatus(`Claimed ${formatUsd(confirmed.claimedFeeUsdc ?? 0)}.`);
      await Promise.all([fetchOverview(), refreshSnapshot(), refreshBalances()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Claim failed.');
      setActionStatus(null);
    } finally {
      setBusyTopicKey(null);
    }
  };

  const handleExitToUsdc = async (targetTopic: string) => {
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }
    const key = `exit:${targetTopic}`;
    setBusyTopicKey(key);
    setActionError(null);
    setActionStatus(null);
    setLastTxSig(null);

    try {
      setActionStatus(`Preparing exit for ${targetTopic}…`);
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

      setActionStatus(`Withdrawing ~${formatUsd(prepared.estimatedUsdcOut)}…`);
      const confRes = await fetch('/api/backend/api/stan/exit/confirm', {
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

      setLastTxSig(confirmed.payoutTxSig ?? null);
      setActionStatus(
        `Exited ${targetTopic} for ${formatUsd(confirmed.exitedUsdc ?? 0)}${
          (confirmed.paidFeeUsdc ?? 0) > 0
            ? ` + ${formatUsd(confirmed.paidFeeUsdc ?? 0)} fees`
            : ''
        }.`,
      );
      await Promise.all([fetchOverview(), refreshSnapshot(), refreshBalances()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Exit failed.');
      setActionStatus(null);
    } finally {
      setBusyTopicKey(null);
    }
  };

  const handleRunRotationCheck = async () => {
    setIsRotatingCheck(true);
    setActionError(null);
    setActionStatus('Checking markets…');
    setLastTxSig(null);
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
      if ((json.rotatedGroups ?? 0) > 0) {
        setActionStatus(
          `Rebalanced ${json.rotatedGroups} market(s) (${formatUsd(json.rotatedUsdc ?? 0)}).`,
        );
      } else {
        setActionStatus(`All ${json.checkedPositions ?? 0} positions are up to date.`);
      }
      await Promise.all([fetchOverview(), refreshSnapshot()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Rebalance check failed.');
      setActionStatus(null);
    } finally {
      setIsRotatingCheck(false);
    }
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
          Back a topic with liquidity and earn 1% fees on every trade.
        </p>
      </div>

      {(actionStatus || actionError) && (
        <div
          role={actionError ? 'alert' : 'status'}
          className={`nb-card-sm flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs font-bold ${
            actionError ? 'bg-[var(--doom-soft)] text-[#7f1d1d]' : 'bg-[var(--bloom-soft)]'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionError ? (
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{actionError ?? actionStatus}</span>
          </div>
          {lastTxSig && (
            <a
              href={solanaExplorerTxUrl(lastTxSig)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-[#141414] bg-[var(--surface)] px-2.5 py-0.5 font-mono text-[11px] font-extrabold hover:bg-[var(--solar)]"
            >
              View Tx
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      )}

      {/* Main 2-column Composer + Your Positions */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Back a Topic */}
        <section
          aria-label="Back a topic"
          className="nb-card flex flex-col justify-between bg-[var(--surface)] p-5 lg:col-span-6"
        >
          <form onSubmit={(e) => void handleStanSubmit(e)} noValidate className="space-y-4">
            <TopicCombobox
              value={topic}
              onChange={(next, fromSelection) => {
                setTopic(next);
                setActionError(null);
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

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor={stakeInputId}
                  className="font-display text-sm font-extrabold tracking-tight"
                >
                  Amount
                </label>
                <span className="text-[11px] font-semibold text-[var(--ink-muted)] tabular-nums">
                  {walletAddress && usdcBalance !== null
                    ? `Balance ${formatUsd(usdcBalance)}`
                    : `Min ${formatUsd(PROTOCOL_MIN_STAN_USD)}`}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                {STAN_PRESETS.map((preset) => {
                  const selected = Number(amountInput) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setAmountInput(String(preset));
                        setStakeTouched(false);
                        setActionError(null);
                        if (topicTrimmed.length >= 2) {
                          void runPreview(topicTrimmed, preset);
                        }
                      }}
                      className={`nb-pill-chip px-3.5 font-mono ${
                        selected
                          ? 'bg-[var(--pink)]'
                          : 'bg-[var(--surface)] hover:bg-[var(--pink-soft)]'
                      }`}
                    >
                      ${preset}
                    </button>
                  );
                })}

                <div className="relative min-w-[100px] flex-1">
                  <input
                    id={stakeInputId}
                    name="amountUsd"
                    type="text"
                    inputMode="decimal"
                    required
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setActionError(null);
                    }}
                    onBlur={() => setStakeTouched(true)}
                    aria-invalid={stakeInvalid ? 'true' : 'false'}
                    placeholder="25"
                    className="nb-input min-h-[40px] py-1.5 font-mono text-sm"
                  />
                </div>

                <button
                  type="button"
                  disabled={topicTrimmed.length < 2 || isPreviewing}
                  onClick={() => void runPreview(topicTrimmed, parsedAmount)}
                  className="nb-pill-chip min-h-[40px] bg-[var(--surface-muted)] px-3 text-xs hover:bg-[var(--solar)] disabled:opacity-50"
                >
                  {isPreviewing && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  Preview
                </button>
              </div>

              {stakeInvalid && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Enter ${PROTOCOL_MIN_STAN_USD} to $50,000.
                </p>
              )}

              {insufficientBalance && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[#141414] bg-[var(--solar-soft)] px-3 py-2 text-xs font-bold">
                  <span>Balance below {formatUsd(parsedAmount)}.</span>
                  <button
                    type="button"
                    onClick={() => void mintTestUsdc()}
                    disabled={isMintingFaucet}
                    className="nb-pill-chip min-h-[30px] bg-[var(--bloom)] px-2.5 text-[11px]"
                  >
                    {isMintingFaucet ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Coins className="h-3 w-3" aria-hidden="true" />
                    )}
                    Get USDC
                  </button>
                </div>
              )}
            </div>

            {previewError && (
              <div className="rounded-xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]">
                {previewError}
              </div>
            )}

            {preview && (
              <div className="space-y-2 rounded-2xl border-2 border-[#141414] bg-[var(--pink-soft)]/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
                  <span>
                    {preview.topic} · {preview.pools.length}{' '}
                    {preview.pools.length === 1 ? 'market' : 'markets'}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                    ~{preview.avgEstimatedPoolSharePct.toFixed(1)}% share
                    {preview.poolsToCreate > 0 && preview.seedFeeUsdc > 0
                      ? ` · ${formatUsd(preview.seedFeeUsdc)} setup fee`
                      : ''}
                  </span>
                </div>

                <ul className="space-y-1.5">
                  {preview.pools.map((pool) => (
                    <li
                      key={pool.conditionId}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#141414]/60 bg-[var(--surface)] px-3 py-2 text-xs"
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

            <details className="nb-details rounded-xl border border-[#141414]/25 bg-[var(--surface-muted)]/45 px-3 py-2 text-xs">
              <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                <ChevronRight
                  className="nb-details-chevron h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>How it works</span>
              </summary>
              <p className="mt-1.5 font-medium text-[var(--ink-muted)]">
                Your deposit splits across active markets for this topic, collects 1% fees from every trade, and automatically rotates into fresh markets as old ones expire.
              </p>
            </details>

            <button
              type="submit"
              disabled={isStaning || (Boolean(walletAddress) && insufficientBalance)}
              className="nb-btn w-full bg-[var(--pink)] py-3 text-sm font-extrabold hover:bg-[var(--solar)] disabled:opacity-55"
            >
              {isStaning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{actionStatus ?? 'Adding…'}</span>
                </>
              ) : !walletAddress ? (
                <>
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                  <span>Connect Wallet</span>
                </>
              ) : (
                <>
                  <HeartHandshake className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Back {topicTrimmed || 'Topic'} ·{' '}
                    {formatUsd(Number.isFinite(parsedAmount) ? parsedAmount : 25)}
                  </span>
                </>
              )}
            </button>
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
                onClick={() => void handleRunRotationCheck()}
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
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#141414]/25 bg-[var(--surface-muted)]/35 p-6 text-center">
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
            <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-[#141414]/25 bg-[var(--surface-muted)]/35 p-6 text-center">
              <p className="text-sm font-extrabold">No active positions</p>
              <p className="text-xs font-medium text-[var(--ink-muted)]">
                Pick a topic to start earning 1% fees.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {walletTopicGroups.map((group) => {
                const claimBusy = busyTopicKey === `claim:${group.topic}`;
                const exitBusy = busyTopicKey === `exit:${group.topic}`;
                const anyBusy = busyTopicKey !== null;

                return (
                  <li
                    key={group.topic}
                    className="rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/45 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-base font-extrabold">{group.topic}</span>
                        {group.isSeeder && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#141414] bg-[var(--solar)] px-2 py-0.5 font-mono text-[10px] font-extrabold">
                            <Crown className="h-3 w-3" aria-hidden="true" />
                            Seeder
                          </span>
                        )}
                        {group.rotationCount > 0 && (
                          <span className="rounded-full border border-[#141414] bg-[var(--bloom-soft)] px-2 py-0.5 font-mono text-[10px] font-extrabold">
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

                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-[#141414] bg-[var(--surface)] p-2.5 font-mono text-xs">
                      <div>
                        <div className="text-[10px] font-bold uppercase text-[var(--ink-muted)]">
                          Fees
                        </div>
                        <div className="font-extrabold text-[#15803d] tabular-nums">
                          {formatUsd(group.accruedFeeUsdc)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase text-[var(--ink-muted)]">
                          If YES
                        </div>
                        <div className="font-extrabold tabular-nums">
                          {formatUsd(group.ifYesWinsUsdc)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase text-[var(--ink-muted)]">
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
                        disabled={anyBusy}
                        onClick={() => void handleClaimFees(group.topic)}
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
                        disabled={anyBusy}
                        onClick={() => void handleExitToUsdc(group.topic)}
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
            <details className="nb-details mt-4 border-t-2 border-dashed border-[#141414]/15 pt-3 text-xs">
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
                { id: 'rotations', label: 'Rotations' },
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
              <p className="rounded-2xl border-2 border-dashed border-[#141414]/25 bg-[var(--surface-muted)]/35 p-6 text-center text-xs font-bold text-[var(--ink-muted)]">
                No topic backers yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {visibleTopicSummaries.map((ts) => (
                  <div
                    key={ts.topic}
                    className="rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/35 p-3.5"
                  >
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setTopic(ts.topic);
                            void runPreview(ts.topic, parsedAmount);
                          }}
                          className="cursor-pointer rounded-full border border-[#141414] bg-[var(--pink)] px-2.5 py-0.5 text-xs font-extrabold hover:bg-[var(--solar)]"
                        >
                          {ts.topic}
                        </button>
                        <span className="font-mono text-[11px] font-bold text-[var(--ink-muted)]">
                          {ts.stanCount} {ts.stanCount === 1 ? 'backer' : 'backers'}
                        </span>
                      </div>
                      <div className="font-mono text-xs font-extrabold">
                        {formatUsd(ts.totalDepositedUsdc)} ·{' '}
                        <span className="text-[#15803d]">{formatUsd(ts.totalFeesUsdc)} fees</span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {ts.leaderboard.slice(0, 5).map((entry, idx) => (
                        <div
                          key={`${ts.topic}-${entry.walletAddress}`}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#141414]/60 bg-[var(--surface)] px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#141414] bg-[var(--solar-soft)] font-mono text-[10px] font-extrabold">
                              {idx + 1}
                            </span>
                            <span className="font-mono font-bold">
                              {truncateAddress(entry.walletAddress, 4, 4)}
                            </span>
                            {entry.isSeeder && (
                              <span className="rounded-full border border-[#141414] bg-[var(--solar)] px-1.5 py-0.5 font-mono text-[9px] font-extrabold">
                                Seeder
                              </span>
                            )}
                          </div>
                          <div className="shrink-0 text-right font-mono">
                            <span className="font-extrabold">{formatUsd(entry.depositedUsdc)}</span>
                            <span className="ml-2 text-[10px] font-extrabold text-[#15803d]">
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
              <p className="rounded-2xl border-2 border-dashed border-[#141414]/25 bg-[var(--surface-muted)]/35 p-6 text-center text-xs font-bold text-[var(--ink-muted)]">
                No fee payouts yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {overview?.recentFeeEvents.slice(0, 10).map((ev) => (
                  <li
                    key={ev.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#141414]/60 bg-[var(--surface-muted)]/40 px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-[#141414] bg-[var(--solar-soft)] px-1.5 py-0.5 font-mono text-[9px] font-extrabold">
                        {ev.trade_action}
                      </span>
                      {ev.topic && <span className="font-extrabold">{ev.topic}</span>}
                      <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
                        {formatUsd(ev.swap_volume_usdc)} vol · {formatTimeAgo(ev.created_at)}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono">
                      <span className="font-extrabold text-[#15803d]">
                        +{formatUsd(ev.distributed_to_stans_usdc)}
                      </span>
                      {adminMode && (
                        <a
                          href={solanaExplorerTxUrl(ev.trade_tx_sig)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="View transaction"
                          className="inline-flex items-center text-[var(--ink-muted)] hover:text-[var(--ink)]"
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
              <p className="rounded-2xl border-2 border-dashed border-[#141414]/25 bg-[var(--surface-muted)]/35 p-6 text-center text-xs font-bold text-[var(--ink-muted)]">
                No rotations yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {overview?.recentRotations.slice(0, 10).map((rot) => (
                  <li
                    key={rot.id}
                    className="rounded-xl border border-[#141414]/60 bg-[var(--surface-muted)]/40 px-3 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-[#141414] bg-[var(--pink-soft)] px-2 py-0.5 text-[10px] font-extrabold">
                          {rot.topic}
                        </span>
                        <span className="font-mono text-[10px] font-bold text-[var(--ink-muted)]">
                          {truncateAddress(rot.wallet_address, 4, 4)} · {formatTimeAgo(rot.created_at)}
                        </span>
                      </div>
                      <span className="font-mono font-extrabold text-[#15803d]">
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
