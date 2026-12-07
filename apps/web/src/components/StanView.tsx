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
import { PROTOCOL_MIN_STAN_USD, STAN_SEED_FEE_USDC } from '@doomorbloom/shared';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Award,
  CheckCircle2,
  Coins,
  Crown,
  Flame,
  HeartHandshake,
  Loader2,
  LogOut,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAppState } from '@/components/AppContext';
import { AgentAvatar } from '@/components/Mascots';
import { TopicCombobox } from '@/components/TopicCombobox';
import {
  formatCents,
  formatMarketSourceLabel,
  formatTimeAgo,
  formatUsd,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';
import { executePreparedVersionedTxs } from '@/lib/solana';

const STAN_PRESETS = [10, 25, 50, 100] as const;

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
  const topicInputRef = useRef<HTMLInputElement | null>(null);

  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();

  const {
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
    health,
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
          throw new Error(json.error || `Preview failed (HTTP ${res.status})`);
        }
        setPreview(json);
      } catch (err) {
        setPreviewError(err instanceof Error ? err.message : 'Failed to preview topic pools.');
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
      setActionStatus('Bloomer & Boomer preparing Autopilot Stan Vault…');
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
        throw new Error(prepared.error || `Prepare failed (HTTP ${prepRes.status})`);
      }

      setActionStatus('Approve 1-click Autopilot Stan deposit in Phantom…');
      const { primarySignature } = await executePreparedVersionedTxs({
        connection,
        serializedTxs:
          prepared.serializedTxs.length > 0 ? prepared.serializedTxs : [prepared.serializedTx],
        sendTransaction: (tx, conn) => sendTransaction(tx, conn, { skipPreflight: false }),
      });

      setActionStatus('Boomer deploying liquidity across topic pools on Devnet…');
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
        throw new Error(confirmed.error || `Confirm failed (HTTP ${confRes.status})`);
      }

      setLastTxSig(confirmed.vaultTxSigs?.[0] ?? primarySignature);
      setActionStatus(
        `Autopilot active! Boomer deployed your ${prepared.topic} liquidity and will auto-rotate + compound fees.`,
      );
      await Promise.all([
        fetchOverview(),
        refreshSnapshot(),
        refreshBalances(),
        runPreview(prepared.topic, parsedAmount),
      ]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Stan deposit failed.');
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
      setActionStatus(`Checking accrued 1% fees for ${targetTopic}…`);
      const prepRes = await fetch('/api/backend/api/stan/claim/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic: targetTopic, userAddress: walletAddress }),
      });
      const prepared = (await prepRes.json().catch(() => ({}))) as PrepareStanClaimResponse & {
        error?: string;
      };
      if (!prepRes.ok) {
        throw new Error(prepared.error || `Claim prepare failed (HTTP ${prepRes.status})`);
      }

      if (prepared.claimableFeeUsdc < 0.0001) {
        setActionStatus(`No unclaimed fees on ${targetTopic} yet (fees also auto-compound on rotation).`);
        return;
      }

      setActionStatus(`Boomer sending ${formatUsd(prepared.claimableFeeUsdc)} mUSDC to your wallet…`);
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
        throw new Error(confirmed.error || `Claim confirm failed (HTTP ${confRes.status})`);
      }

      setLastTxSig(confirmed.feeTxSig ?? null);
      setActionStatus(
        `Claimed ${formatUsd(confirmed.claimedFeeUsdc ?? 0)} Stan swap fees for ${targetTopic}!`,
      );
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
      setActionStatus(`Preparing 1-click Autopilot exit → USDC for ${targetTopic}…`);
      const prepRes = await fetch('/api/backend/api/stan/exit/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic: targetTopic, userAddress: walletAddress }),
      });
      const prepared = (await prepRes.json().catch(() => ({}))) as PrepareStanExitResponse & {
        error?: string;
      };
      if (!prepRes.ok) {
        throw new Error(prepared.error || `Exit prepare failed (HTTP ${prepRes.status})`);
      }

      setActionStatus(
        `Boomer withdrawing ~${formatUsd(prepared.estimatedUsdcOut)} mUSDC + fees to your wallet…`,
      );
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
        throw new Error(confirmed.error || `Exit failed (HTTP ${confRes.status})`);
      }

      setLastTxSig(confirmed.payoutTxSig ?? null);
      setActionStatus(
        `Exited ${targetTopic} for ${formatUsd(confirmed.exitedUsdc ?? 0)} mUSDC${
          (confirmed.paidFeeUsdc ?? 0) > 0
            ? ` + ${formatUsd(confirmed.paidFeeUsdc ?? 0)} fees`
            : ''
        }!`,
      );
      await Promise.all([fetchOverview(), refreshSnapshot(), refreshBalances()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '1-click exit failed.');
      setActionStatus(null);
    } finally {
      setBusyTopicKey(null);
    }
  };

  const handleRunRotationCheck = async () => {
    setIsRotatingCheck(true);
    setActionError(null);
    setActionStatus('Boomer scanning active Stan pools for expiry, extreme odds, and better yield…');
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
        compoundedFeeUsdc?: number;
      };
      if (!res.ok) {
        throw new Error(json.error || `Rotation check failed (HTTP ${res.status})`);
      }
      if ((json.rotatedGroups ?? 0) > 0) {
        setActionStatus(
          `Rotated ${json.rotatedGroups} stale pool(s): ${formatUsd(
            json.rotatedUsdc ?? 0,
          )} + ${formatUsd(json.compoundedFeeUsdc ?? 0)} compounded fees moved to fresh pools!`,
        );
      } else {
        setActionStatus(
          `Checked ${json.checkedPositions ?? 0} active Autopilot pool(s) — all are already in optimal yield range.`,
        );
      }
      await Promise.all([fetchOverview(), refreshSnapshot()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Rotation check failed.');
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

  const seedFeeDisplay = overview?.seedFeeUsdc ?? STAN_SEED_FEE_USDC;

  return (
    <div className="nb-enter space-y-7">
      {/* Hero */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="nb-badge bg-[var(--pink-soft)]">
            <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
            Stan · Autopilot Topic LP
          </span>
          <span className="nb-badge bg-[var(--bloom-soft)] font-mono">
            Auto-Rotate + Auto-Compound
          </span>
          <span className="nb-badge bg-[var(--solar-soft)] font-mono">
            1% Swap Fees · Both DOOM &amp; BLOOM
          </span>
          <span className="nb-badge bg-[var(--surface)] font-mono">
            Seed Fee: {seedFeeDisplay > 0 ? formatUsd(seedFeeDisplay) : '$0.00 (Free)'}
          </span>
        </div>

        <h1 className="text-2xl font-extrabold tracking-tight sm:text-4xl">
          <span>Don&apos;t pick a side. </span>
          <span className="nb-sticker-word mx-0.5 -rotate-1 bg-[var(--pink)] text-[var(--ink)]">
            Stan
          </span>
          <span> the topic.</span>
        </h1>

        <p className="max-w-2xl text-sm font-medium text-[var(--ink-muted)]">
          Deploy once in 1 Phantom click. <strong>Boomer Autopilot</strong> spreads your USDC across
          the topic&apos;s best <code className="font-mono font-bold">pm-AMM</code> pools, collects
          1% swap fees from both <strong>DOOM</strong> &amp; <strong>BLOOM</strong> bets, and{' '}
          <strong>auto-rotates + compounds</strong> into fresh pools whenever markets expire or hit
          late-life LVR decay.
        </p>
      </div>

      {(actionStatus || actionError) && (
        <div
          role={actionError ? 'alert' : 'status'}
          className={`nb-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs font-bold ${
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
              className="inline-flex items-center gap-1 rounded-full border border-[#141414] bg-[var(--surface)] px-2.5 py-1 font-mono text-[11px] font-extrabold hover:bg-[var(--solar)]"
            >
              Devnet Tx
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      )}

      {/* Main 2-column Composer + My Autopilot Positions */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Stan Composer */}
        <section
          aria-label="Stan a Topic Composer"
          className="nb-card flex flex-col justify-between bg-[var(--surface)] p-5 sm:p-6 lg:col-span-6"
        >
          <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border-2 border-[#141414] bg-[var(--pink)] shadow-[2px_2px_0_#141414]">
                  <HeartHandshake className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-display text-base font-extrabold tracking-tight sm:text-lg">
                    Back a Topic (Autopilot)
                  </h2>
                  <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                    Boomer manages pools, rotates expiries &amp; compounds 1% fees
                  </p>
                </div>
              </div>

              <span className="nb-badge bg-[var(--pink-soft)] font-mono text-[11px]">
                1-click Phantom deposit
              </span>
            </div>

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
                    2. Autopilot Capital (mUSDC) <span aria-hidden="true">*</span>
                  </label>
                  <span className="text-[11px] font-semibold text-[var(--ink-muted)] tabular-nums">
                    {walletAddress && usdcBalance !== null
                      ? `Available ${formatUsd(usdcBalance)} · Min ${formatUsd(PROTOCOL_MIN_STAN_USD)}`
                      : `Min ${formatUsd(PROTOCOL_MIN_STAN_USD)} · Devnet mUSDC`}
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

                  <div className="relative min-w-[110px] flex-1">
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
                    className="nb-btn bg-[var(--surface-muted)] px-3 py-2 text-xs hover:bg-[var(--solar)] disabled:opacity-50"
                  >
                    {isPreviewing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Preview Pools
                  </button>
                </div>

                {stakeInvalid && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Enter an amount between ${PROTOCOL_MIN_STAN_USD} and $50,000.
                  </p>
                )}

                {insufficientBalance && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[#141414] bg-[var(--solar-soft)] px-3 py-2 text-xs font-bold">
                    <span>Balance is below {formatUsd(parsedAmount)} mUSDC.</span>
                    <button
                      type="button"
                      onClick={() => void mintTestUsdc()}
                      disabled={isMintingFaucet}
                      className="nb-btn bg-[var(--solar)] px-3 py-1 text-[11px]"
                    >
                      {isMintingFaucet ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Coins className="h-3 w-3" aria-hidden="true" />
                      )}
                      Mint 1,000 Test USDC
                    </button>
                  </div>
                )}
              </div>

              {/* Autopilot Rules Box */}
              <div className="rounded-2xl border-2 border-[#141414] bg-[var(--lilac-soft)]/55 p-3 text-xs">
                <div className="flex items-center gap-2 font-extrabold">
                  <AgentAvatar role="warden" className="h-6 w-6 shrink-0" />
                  <span>Boomer Autopilot Rules</span>
                </div>
                <ul className="mt-1.5 space-y-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                  <li>• Rotates immediately on expiry/settlement (0% swap fee) to fresh topic pools.</li>
                  <li>• Pre-expiry guard: rotates before &lt;6h LVR spike or &gt;95¢ dead-zones if a better pool exists.</li>
                  <li>• Auto-compounds accrued 1% creator fees directly into each rotation.</li>
                </ul>
              </div>

              {/* Pool Preview Card */}
              {previewError && (
                <div className="rounded-xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]">
                  {previewError}
                </div>
              )}

              {preview && (
                <div className="space-y-2.5 rounded-2xl border-2 border-[#141414] bg-[var(--pink-soft)]/55 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AgentAvatar role="scout" className="h-6 w-6 shrink-0" />
                      <span className="text-xs font-extrabold uppercase">
                        {preview.topic} · {preview.pools.length} Target Pool
                        {preview.pools.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-extrabold">
                      <span className="rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5">
                        Avg Share ~{preview.avgEstimatedPoolSharePct.toFixed(1)}%
                      </span>
                      {preview.poolsToCreate > 0 && (
                        <span className="rounded-full border border-[#141414] bg-[var(--solar)] px-2 py-0.5">
                          +{preview.poolsToCreate} Auto-Seed (Fee {formatUsd(preview.seedFeeUsdc)})
                        </span>
                      )}
                    </div>
                  </div>

                  <ul className="space-y-1.5">
                    {preview.pools.map((pool) => (
                      <li
                        key={pool.conditionId}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#141414] bg-[var(--surface)] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full border border-[#141414] px-1.5 py-0.5 font-mono text-[9px] font-extrabold ${
                                pool.needsCreate ? 'bg-[var(--solar)]' : 'bg-[var(--bloom-soft)]'
                              }`}
                            >
                              {pool.needsCreate ? 'OG SEEDER' : 'LIVE POOL'}
                            </span>
                            <span className="rounded-full border border-[#141414]/40 bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[9px] font-bold">
                              {formatMarketSourceLabel(pool.sourceType, pool.conditionId)}
                            </span>
                            <span className="font-mono text-[10px] font-bold text-[var(--ink-muted)]">
                              YES {formatCents(pool.yesPrice)}
                            </span>
                          </div>
                          <p className="mt-1 truncate font-bold">{pool.question}</p>
                        </div>
                        <div className="shrink-0 text-right font-mono">
                          <div className="text-xs font-extrabold">{formatUsd(pool.allocatedUsdc)}</div>
                          <div className="text-[10px] font-bold text-[var(--ink-muted)]">
                            {pool.estimatedPoolSharePct.toFixed(1)}% share
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={isStaning || (Boolean(walletAddress) && insufficientBalance)}
                  className="nb-btn w-full bg-[var(--pink)] py-3 text-sm font-extrabold hover:bg-[var(--solar)] disabled:opacity-55"
                >
                  {isStaning ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      {actionStatus ?? 'Deploying Autopilot Stan…'}
                    </>
                  ) : !walletAddress ? (
                    <>
                      <Wallet className="h-4 w-4" aria-hidden="true" />
                      Connect Wallet to Stan
                    </>
                  ) : (
                    <>
                      <HeartHandshake className="h-4 w-4" aria-hidden="true" />
                      Stan {topicTrimmed || 'Topic'} · {formatUsd(Number.isFinite(parsedAmount) ? parsedAmount : 25)} (Autopilot)
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t-2 border-dashed border-[#141414]/25 pt-3 text-[11px] font-bold text-[var(--ink-muted)]">
            <span>Pools live on Devnet: {health?.activeDevnetMarketsCount ?? '—'}</span>
            <span>Exit anytime in 1 click → clean mUSDC</span>
          </div>
        </section>

        {/* Right: My Autopilot Stan Positions */}
        <section
          aria-label="My Autopilot Positions"
          className="nb-card flex flex-col bg-[var(--surface)] p-5 sm:p-6 lg:col-span-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-extrabold tracking-tight sm:text-lg">
                My Topic Backing
              </h2>
              <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                Auto-rotated &amp; auto-compounded by Boomer · 1-click claim or exit
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isRotatingCheck}
                onClick={() => void handleRunRotationCheck()}
                className="nb-btn bg-[var(--lilac-soft)] px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-[var(--lilac)] disabled:opacity-50"
                title="Trigger Boomer's expiry & yield rotation check right now"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isRotatingCheck ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Rotate Check
              </button>
              <span className="nb-badge bg-[var(--sky-soft)] font-mono">
                {walletTopicGroups.length} Topic{walletTopicGroups.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          {!walletAddress ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#141414]/30 bg-[var(--surface-muted)]/40 p-6 text-center">
              <HeartHandshake className="h-8 w-8 text-[var(--ink-muted)]" aria-hidden="true" />
              <p className="text-sm font-bold text-[var(--ink-muted)]">
                Connect your Solana wallet to track your Autopilot Stan positions, rotations, and 1% fee payouts.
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
              Loading Devnet Autopilot positions…
            </div>
          ) : walletTopicGroups.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#141414]/30 bg-[var(--surface-muted)]/40 p-6 text-center">
              <Flame className="h-7 w-7 text-[var(--ink-muted)]" aria-hidden="true" />
              <p className="text-sm font-extrabold">No active Stan positions yet.</p>
              <p className="max-w-sm text-xs font-medium text-[var(--ink-muted)]">
                Pick any topic on the left—Boomer spins up pools if needed, earns 1% fees from both sides, and keeps your capital rotating.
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
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-base font-extrabold">{group.topic}</span>
                          <span className="rounded-full border border-[#141414] bg-[var(--lilac-soft)] px-2 py-0.5 font-mono text-[10px] font-extrabold">
                            AUTOPILOT
                          </span>
                          {group.isSeeder && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#141414] bg-[var(--solar)] px-2 py-0.5 font-mono text-[10px] font-extrabold">
                              <Crown className="h-3 w-3" aria-hidden="true" />
                              OG Seeder
                            </span>
                          )}
                          {group.rotationCount > 0 && (
                            <span className="rounded-full border border-[#141414] bg-[var(--bloom-soft)] px-2 py-0.5 font-mono text-[10px] font-extrabold">
                              ↻ {group.rotationCount}x Rotated
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right font-mono">
                        <div className="text-sm font-extrabold tabular-nums">
                          {formatUsd(group.liveValueUsdc)}
                        </div>
                        <div className="text-[10px] font-bold text-[var(--ink-muted)]">
                          Capital {formatUsd(group.depositedUsdc)}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-[#141414] bg-[var(--surface)] p-2.5 font-mono text-xs">
                      <div>
                        <div className="text-[10px] font-bold uppercase text-[var(--ink-muted)]">
                          Fees Earned
                        </div>
                        <div className="font-extrabold text-[#15803d] tabular-nums">
                          {formatUsd(group.accruedFeeUsdc)}
                        </div>
                        <div className="text-[10px] font-semibold text-[var(--ink-muted)]">
                          Claimable {formatUsd(group.claimableFeeUsdc)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase text-[var(--ink-muted)]">
                          If YES Wins
                        </div>
                        <div className="font-extrabold tabular-nums">
                          {formatUsd(group.ifYesWinsUsdc)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase text-[var(--ink-muted)]">
                          If NO Wins
                        </div>
                        <div className="font-extrabold tabular-nums">
                          {formatUsd(group.ifNoWinsUsdc)}
                        </div>
                      </div>
                    </div>

                    <ul className="mt-2.5 space-y-1">
                      {group.positions.map((pos) => (
                        <li
                          key={pos.id}
                          className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--ink-muted)]"
                        >
                          <span className="truncate">• {pos.question}</span>
                          <span className="shrink-0 font-mono font-bold text-[var(--ink)]">
                            {pos.poolSharePct.toFixed(1)}% LP · YES {formatCents(pos.yesPrice)}
                          </span>
                        </li>
                      ))}
                    </ul>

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
                        Claim Fees ({formatUsd(group.claimableFeeUsdc)})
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
                        1-Click Exit → USDC
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {exitedWalletPositions.length > 0 && (
            <div className="mt-4 border-t-2 border-dashed border-[#141414]/20 pt-3">
              <div className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                Exited Stan History ({exitedWalletPositions.length})
              </div>
              <div className="space-y-1">
                {exitedWalletPositions.slice(0, 4).map((pos) => (
                  <div
                    key={pos.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-muted)]/60 px-2.5 py-1.5 text-[11px] font-semibold"
                  >
                    <span className="truncate">
                      <strong>{pos.topic}</strong> · {pos.question}
                    </span>
                    <span className="shrink-0 font-mono font-bold">
                      Out {formatUsd(pos.exited_usdc ?? 0)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Bottom: Leaderboards + Fee Stream + Auto-Rotation Log */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Topic Stan Leaderboard */}
        <section
          aria-label="Topic Stan Leaderboard"
          className="nb-card bg-[var(--surface)] p-5 sm:p-6 lg:col-span-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5" aria-hidden="true" />
              <div>
                <h2 className="font-display text-base font-extrabold tracking-tight sm:text-lg">
                  Topic Stan Leaderboard
                </h2>
                <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  Top ride-or-die liquidity backers per topic
                </p>
              </div>
            </div>

            {(overview?.topicSummaries.length ?? 0) > 0 && (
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

          {visibleTopicSummaries.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-[#141414]/25 bg-[var(--surface-muted)]/40 p-6 text-center text-xs font-bold text-[var(--ink-muted)]">
              No topic Stans indexed yet. Back a topic above to claim the #1 OG Seeder spot!
            </div>
          ) : (
            <div className="space-y-4">
              {visibleTopicSummaries.map((ts) => (
                <div
                  key={ts.topic}
                  className="rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/40 p-3.5"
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
                        {ts.stanCount} Stan{ts.stanCount === 1 ? '' : 's'} · {ts.poolCount} pool
                        {ts.poolCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="font-mono text-xs font-extrabold">
                      {formatUsd(ts.totalDepositedUsdc)} LP ·{' '}
                      <span className="text-[#15803d]">{formatUsd(ts.totalFeesUsdc)} fees</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {ts.leaderboard.slice(0, 5).map((entry, idx) => (
                      <div
                        key={`${ts.topic}-${entry.walletAddress}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#141414] bg-[var(--surface)] px-3 py-2 text-xs"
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
                              OG SEEDER
                            </span>
                          )}
                        </div>
                        <div className="shrink-0 font-mono text-right">
                          <span className="font-extrabold">{formatUsd(entry.depositedUsdc)}</span>
                          <span className="ml-2 text-[10px] font-bold text-[var(--ink-muted)]">
                            ({entry.poolSharePct.toFixed(1)}%)
                          </span>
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
        </section>

        {/* Right bottom stack: Auto-Rotation Feed + 1% Fee Stream */}
        <div className="space-y-5 lg:col-span-6">
          {/* Auto-Rotation Feed */}
          <section
            aria-label="Autopilot Rotation Log"
            className="nb-card bg-[var(--surface)] p-5 sm:p-6"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <RefreshCw className="h-5 w-5" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-base font-extrabold tracking-tight sm:text-lg">
                    Autopilot Rotations
                  </h2>
                  <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                    Expired &amp; low-LVR capital rolled + compounded automatically
                  </p>
                </div>
              </div>
              <span className="nb-badge bg-[var(--lilac-soft)] font-mono">60s Keeper</span>
            </div>

            {(overview?.recentRotations.length ?? 0) === 0 ? (
              <div className="rounded-2xl border-2 border-dashed border-[#141414]/25 bg-[var(--surface-muted)]/40 p-5 text-center text-xs font-bold text-[var(--ink-muted)]">
                No rotations executed yet. When a pool resolves, nears &lt;6h expiry, or hits &gt;95¢, Boomer rotates capital here.
              </div>
            ) : (
              <ul className="space-y-2">
                {overview?.recentRotations.slice(0, 8).map((rot) => (
                  <li
                    key={rot.id}
                    className="rounded-xl border border-[#141414] bg-[var(--surface-muted)]/45 px-3 py-2.5 text-xs"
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
                      {rot.tx_sig && (
                        <a
                          href={solanaExplorerTxUrl(rot.tx_sig)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-0.5 font-mono font-bold text-[var(--ink)] underline"
                        >
                          tx
                          <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Live 1% Fee Stream */}
          <section
            aria-label="Live Stan Fee Stream"
            className="nb-card bg-[var(--surface)] p-5 sm:p-6"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-base font-extrabold tracking-tight sm:text-lg">
                    1% Swap Fee Stream
                  </h2>
                  <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                    Every APE, FADE &amp; sell feeds topic Stans
                  </p>
                </div>
              </div>
              <span className="nb-badge bg-[var(--bloom-soft)] font-mono">Live</span>
            </div>

            {(overview?.recentFeeEvents.length ?? 0) === 0 ? (
              <div className="rounded-2xl border-2 border-dashed border-[#141414]/25 bg-[var(--surface-muted)]/40 p-5 text-center text-xs font-bold text-[var(--ink-muted)]">
                Swap fee distributions appear here whenever traders swap on Stan-backed pm-AMM pools.
              </div>
            ) : (
              <ul className="space-y-2">
                {overview?.recentFeeEvents.slice(0, 8).map((ev) => (
                  <li
                    key={ev.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#141414] bg-[var(--surface-muted)]/45 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-[#141414] bg-[var(--solar-soft)] px-1.5 py-0.5 font-mono text-[9px] font-extrabold">
                          {ev.trade_action}
                        </span>
                        {ev.topic && <span className="font-extrabold">{ev.topic}</span>}
                        <span className="text-[10px] font-semibold text-[var(--ink-muted)]">
                          {formatTimeAgo(ev.created_at)}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] font-semibold text-[var(--ink-muted)]">
                        Vol {formatUsd(ev.swap_volume_usdc)} → {ev.stan_count} Stan
                        {ev.stan_count === 1 ? '' : 's'}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono">
                      <div className="font-extrabold text-[#15803d]">
                        +{formatUsd(ev.distributed_to_stans_usdc)}
                      </div>
                      <a
                        href={solanaExplorerTxUrl(ev.trade_tx_sig)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 text-[10px] font-bold underline"
                      >
                        tx
                        <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
