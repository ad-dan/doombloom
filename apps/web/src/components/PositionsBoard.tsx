'use client';

import type { PositionRecord, SolMarketRecord, ThesisRecord } from '@doomorbloom/shared';
import {
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Gavel,
  Layers,
  Loader2,
  RefreshCw,
  Rocket,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminPositionDetails } from '@/components/AdminPositionDetails';
import { useAppState } from '@/components/AppContext';
import {
  BloomMascot,
  DoomBloomDuoScene,
  DoomMascot,
  SquiggleTrend,
} from '@/components/Mascots';
import {
  formatCents,
  formatSignedUsd,
  formatTimeAgo,
  formatUsd,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';
import {
  isActiveConvictionLifecycle,
  summarizeConviction,
  type ConvictionLifecycle,
  type ConvictionSummary,
} from '@/lib/positions';

interface PositionsBoardProps {
  theses: ThesisRecord[];
  positions: PositionRecord[];
  marketsByKey?: Map<string, SolMarketRecord>;
  adminMode?: boolean;
  isLoadingSnapshot?: boolean;
  onDataUpdated: () => Promise<void>;
}

type StatusFilter = 'all' | 'active' | 'closed';
type ActionFilter = 'all' | 'ORIGINAL' | 'APE' | 'FADE';

function lifecycleBadge(lifecycle: ConvictionLifecycle): { label: string; className: string } {
  switch (lifecycle) {
    case 'opening':
      return { label: 'Opening…', className: 'bg-[var(--solar)]' };
    case 'partial':
      return { label: 'Settling', className: 'bg-[var(--solar)]' };
    case 'closed':
      return { label: 'Closed', className: 'bg-[var(--surface-muted)]' };
    case 'settled':
      return { label: 'Settled', className: 'bg-[var(--bloom)]' };
    case 'failed':
      return { label: 'Failed', className: 'bg-[var(--doom-soft)]' };
    default:
      return { label: 'Live', className: 'bg-[var(--sky)]' };
  }
}

export function PositionsBoard({
  theses,
  positions,
  marketsByKey,
  adminMode = false,
  isLoadingSnapshot = false,
  onDataUpdated,
}: PositionsBoardProps) {
  const {
    walletAddress,
    isDemoWallet,
    sessionAuthenticated,
    ensureSession,
    authorizedFetch,
    setWalletDialogOpen,
    refreshBalances,
    pushToast,
    updateToast,
  } = useAppState();

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [actionFilter, setActionFilter] = useState<ActionFilter>('all');
  const [adminScope, setAdminScope] = useState<'mine' | 'all'>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isAutoSettling, setIsAutoSettling] = useState(false);
  const [oracleNotice, setOracleNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [busyLegKeys, setBusyLegKeys] = useState<Set<string>>(() => new Set());
  const [legFeedback, setLegFeedback] = useState<
    Record<string, { text: string; txSig?: string | null; isError?: boolean }>
  >({});

  const markLegBusy = useCallback((key: string, busy: boolean) => {
    if (!mountedRef.current) return;
    setBusyLegKeys((prev) => {
      const next = new Set(prev);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const effectiveScope: 'mine' | 'all' =
    adminMode ? adminScope : walletAddress ? 'mine' : 'all';

  const scopedTheses = useMemo(() => {
    const traded = theses.filter(
      (t) =>
        t.status !== 'open' ||
        Boolean(t.trade_tx_sig) ||
        positions.some((p) => p.thesis_id === t.id),
    );
    if (effectiveScope === 'all') return traded;
    if (!walletAddress) return [];
    return traded.filter((t) => t.user_address === walletAddress);
  }, [effectiveScope, positions, theses, walletAddress]);

  const summaries = useMemo<ConvictionSummary[]>(
    () => scopedTheses.map((t) => summarizeConviction(t, positions, marketsByKey)),
    [marketsByKey, positions, scopedTheses],
  );

  const counts = useMemo(() => {
    let active = 0;
    let closed = 0;
    let created = 0;
    let aped = 0;
    let faded = 0;
    let doomStake = 0;
    let bloomStake = 0;

    for (const s of summaries) {
      if (isActiveConvictionLifecycle(s.lifecycle)) active += 1;
      else closed += 1;

      const action = s.thesis.trade_action ?? 'ORIGINAL';
      if (action === 'APE') aped += 1;
      else if (action === 'FADE') faded += 1;
      else created += 1;

      if (s.lifecycle !== 'failed') {
        if (s.thesis.stance === 'doom') doomStake += s.investedUsd;
        else bloomStake += s.investedUsd;
      }
    }

    const totalStanceStake = doomStake + bloomStake;
    const doomPct = totalStanceStake > 0 ? Math.round((doomStake / totalStanceStake) * 100) : 50;
    return {
      all: summaries.length,
      active,
      closed,
      created,
      aped,
      faded,
      doomPct,
      bloomPct: totalStanceStake > 0 ? 100 - doomPct : 50,
    };
  }, [summaries]);

  const filteredSummaries = useMemo(() => {
    return summaries.filter((s) => {
      if (statusFilter === 'active' && !isActiveConvictionLifecycle(s.lifecycle)) return false;
      if (statusFilter === 'closed' && isActiveConvictionLifecycle(s.lifecycle)) return false;
      if (actionFilter !== 'all') {
        const action = s.thesis.trade_action ?? 'ORIGINAL';
        if (action !== actionFilter) return false;
      }
      return true;
    });
  }, [actionFilter, statusFilter, summaries]);

  const portfolioTotals = useMemo(() => {
    let activeValueUsd = 0;
    let activeStakeUsd = 0;
    let totalPnlUsd = 0;
    let nonFailedInvestedUsd = 0;

    for (const s of summaries) {
      if (s.lifecycle === 'failed') continue;
      if (isActiveConvictionLifecycle(s.lifecycle)) {
        activeValueUsd += s.currentValueUsd;
        activeStakeUsd += s.investedUsd;
      }
      if (s.lifecycle !== 'opening') {
        totalPnlUsd += s.pnlUsd;
        nonFailedInvestedUsd += s.investedUsd;
      }
    }

    const totalPnlPct =
      nonFailedInvestedUsd > 0 ? (totalPnlUsd / nonFailedInvestedUsd) * 100 : 0;

    return {
      activeValueUsd,
      activeStakeUsd,
      totalPnlUsd,
      totalPnlPct,
      activeCount: counts.active,
    };
  }, [counts.active, summaries]);

  const handleRefreshAll = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([onDataUpdated(), refreshBalances()]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleAutoSettleOracles = async () => {
    setIsAutoSettling(true);
    setOracleNotice(null);
    try {
      const res = await fetch('/api/backend/api/markets/auto-settle', {
        method: 'POST',
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        checked?: number;
        settledCount?: number;
      };
      if (!res.ok) {
        throw new Error(json.error || `Auto-settle failed (${res.status})`);
      }
      setOracleNotice({
        text: `Checked ${json.checked ?? 0} market(s), settled ${json.settledCount ?? 0}.`,
      });
      await Promise.all([onDataUpdated(), refreshBalances()]);
    } catch (err) {
      setOracleNotice({
        text: err instanceof Error ? err.message : 'Auto-settlement failed.',
        isError: true,
      });
    } finally {
      setIsAutoSettling(false);
    }
  };

  const handleSellOrClaimLeg = (
    pos: PositionRecord,
    mode: 'sell' | 'claim',
  ) => {
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }
    const key = `${pos.id}:${mode}`;
    markLegBusy(key, true);

    const needsSignInPrompt = !sessionAuthenticated && !isDemoWallet;
    const actionVerb = mode === 'sell' ? 'Selling' : 'Claiming';
    const badgeLabel = mode === 'sell' ? 'SELL' : 'CLAIM';
    const badgeTone = mode === 'sell' ? 'solar' : 'bloom';

    const toastId = pushToast({
      status: 'pending',
      badge: badgeLabel,
      badgeTone,
      title: `${actionVerb} ${pos.side} position…`,
      description: needsSignInPrompt
        ? 'Approve sign-in in your wallet…'
        : pos.question,
    });

    void (async () => {
      try {
        if (needsSignInPrompt) {
          await ensureSession();
          updateToast(toastId, {
            status: 'pending',
            description: pos.question,
          });
        }

        const endpoint =
          mode === 'sell' ? '/api/backend/api/positions/sell' : '/api/backend/api/positions/claim';
        const body =
          mode === 'sell'
            ? { positionId: pos.id, userAddress: walletAddress, sellBps: 10_000 }
            : { positionId: pos.id, userAddress: walletAddress };

        const res = await authorizedFetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = (await res.json().catch(() => ({}))) as {
          payoutUsdc?: number;
          signature?: string | null;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `Failed to ${mode} position (${res.status})`);
        }

        const payoutText =
          typeof json.payoutUsdc === 'number' && json.payoutUsdc > 0
            ? ` ${formatUsd(json.payoutUsdc)}`
            : '';

        updateToast(toastId, {
          status: 'success',
          badge: badgeLabel,
          badgeTone,
          title: mode === 'sell' ? `Sold for${payoutText}` : `Claimed${payoutText}`,
          description: `${pos.question} · added to your Doblo balance.`,
          txSig: json.signature ?? null,
        });

        await Promise.all([onDataUpdated(), refreshBalances()]);
      } catch (err) {
        updateToast(toastId, {
          status: 'error',
          badge: badgeLabel,
          badgeTone,
          title: mode === 'sell' ? 'Sell failed' : 'Claim failed',
          description: err instanceof Error ? err.message : `Failed to ${mode} position.`,
          retryLabel: 'Retry',
          onRetry: () => handleSellOrClaimLeg(pos, mode),
        });
      } finally {
        markLegBusy(key, false);
      }
    })();
  };

  const handleAdminSettleMarket = async (pos: PositionRecord, side: 'yes' | 'no') => {
    const marketKey = pos.market_pda || pos.market_id_hex;
    if (!marketKey) return;
    const key = `${pos.id}:settle:${side}`;
    markLegBusy(key, true);
    try {
      const res = await fetch(
        `/api/backend/api/markets/${encodeURIComponent(marketKey)}/settle`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ side }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        resolveTxSig?: string | null;
        status?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Settle failed (${res.status})`);
      }

      setLegFeedback((prev) => ({
        ...prev,
        [pos.id]: {
          text: `Settled: ${json.status ?? side.toUpperCase()}`,
          txSig: json.resolveTxSig ?? null,
        },
      }));
      await onDataUpdated();
    } catch (err) {
      setLegFeedback((prev) => ({
        ...prev,
        [pos.id]: {
          text: err instanceof Error ? err.message : 'Settlement failed.',
          isError: true,
        },
      }));
    } finally {
      markLegBusy(key, false);
    }
  };

  return (
    <div className="space-y-5">
      {summaries.length > 0 && (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <div className="nb-card bg-[var(--lilac)] p-4">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink)]/80">
              Active Value
            </div>
            <div className="font-display mt-1 text-2xl font-extrabold tabular-nums sm:text-3xl">
              {formatUsd(portfolioTotals.activeValueUsd)}
            </div>
            <div className="mt-1 text-xs font-semibold text-[var(--ink)]/80 tabular-nums">
              Stake {formatUsd(portfolioTotals.activeStakeUsd)}
            </div>
          </div>

          <div className="nb-card flex flex-col justify-between bg-[var(--peach)] p-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink)]/80">
                  Open
                </span>
                <span className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold tabular-nums">
                  {counts.closed} closed
                </span>
              </div>
              <div className="font-display mt-1 text-2xl font-extrabold tabular-nums sm:text-3xl">
                {portfolioTotals.activeCount}
              </div>
            </div>

            <div className="mt-2 space-y-1">
              <div className="flex justify-between text-[10px] font-extrabold uppercase tabular-nums">
                <span>Doom {counts.doomPct}%</span>
                <span>Bloom {counts.bloomPct}%</span>
              </div>
              <div
                className="flex h-2 overflow-hidden rounded-full border-[1.5px] border-[var(--border)] bg-[var(--surface)]"
                aria-hidden="true"
              >
                <div className="bg-[var(--doom)]" style={{ width: `${counts.doomPct}%` }} />
                <div
                  className="border-s border-[var(--border)] bg-[var(--bloom)]"
                  style={{ width: `${counts.bloomPct}%` }}
                />
              </div>
            </div>
          </div>

          <div
            className={`nb-card p-4 ${
              portfolioTotals.totalPnlUsd >= 0
                ? 'bg-[var(--bloom)]'
                : 'bg-[var(--doom-soft)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink)]/80">
                Profit / Loss
              </span>
              <SquiggleTrend
                direction={portfolioTotals.totalPnlUsd >= 0 ? 'up' : 'down'}
                className="h-4 w-7 shrink-0"
              />
            </div>
            <div className="font-display mt-1 flex items-center gap-1.5 text-2xl font-extrabold tabular-nums sm:text-3xl">
              <span>{formatSignedUsd(portfolioTotals.totalPnlUsd)}</span>
            </div>
            <div className="mt-1 inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-extrabold tabular-nums">
              {portfolioTotals.totalPnlPct >= 0 ? '+' : ''}
              {portfolioTotals.totalPnlPct.toFixed(1)}%
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter by action"
            className="flex flex-wrap gap-1.5"
          >
            {(
              [
                { id: 'all', label: `All (${counts.all})` },
                { id: 'ORIGINAL', label: `Created (${counts.created})` },
                { id: 'APE', label: `Aped (${counts.aped})` },
                { id: 'FADE', label: `Faded (${counts.faded})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActionFilter(item.id)}
                aria-pressed={actionFilter === item.id}
                className={`nb-pill-chip min-h-[36px] px-3.5 ${
                  actionFilter === item.id
                    ? 'bg-[var(--lilac)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Filter by status"
            className="flex flex-wrap gap-1.5"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'active', label: `Active (${counts.active})` },
                { id: 'closed', label: `Closed (${counts.closed})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                aria-pressed={statusFilter === item.id}
                className={`nb-pill-chip min-h-[36px] px-3.5 ${
                  statusFilter === item.id
                    ? 'bg-[var(--solar)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {adminMode && walletAddress && (
            <div
              role="group"
              aria-label="Admin position scope"
              className="flex overflow-hidden rounded-full border-2 border-[var(--border)] bg-[var(--surface)] shadow-[2px_2px_0_var(--shadow-color)]"
            >
              <button
                type="button"
                onClick={() => setAdminScope('mine')}
                aria-pressed={adminScope === 'mine'}
                className={`min-h-[36px] cursor-pointer px-3 text-xs font-bold ${
                  adminScope === 'mine'
                    ? 'bg-[var(--sky)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                My Wallet
              </button>
              <button
                type="button"
                onClick={() => setAdminScope('all')}
                aria-pressed={adminScope === 'all'}
                className={`min-h-[36px] cursor-pointer border-s-2 border-[var(--border)] px-3 text-xs font-bold ${
                  adminScope === 'all'
                    ? 'bg-[var(--sky)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                All Users
              </button>
            </div>
          )}

          {adminMode && (
            <button
              type="button"
              onClick={() => void handleAutoSettleOracles()}
              disabled={isAutoSettling}
              className="nb-pill-chip min-h-[36px] bg-[var(--lilac-soft)] px-3.5 hover:bg-[var(--lilac)] disabled:opacity-50"
            >
              {isAutoSettling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Gavel className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isAutoSettling ? 'Settling…' : 'Auto-Settle'}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={isRefreshing}
            className="nb-pill-chip min-h-[36px] bg-[var(--surface)] px-3.5 hover:bg-[var(--sky-soft)] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isRefreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {oracleNotice && (
        <div
          role="status"
          className={`nb-card-sm px-4 py-2.5 text-xs font-bold ${
            oracleNotice.isError
              ? 'bg-[var(--doom-soft)] text-[var(--tone-negative)]'
              : 'bg-[var(--bloom-soft)] text-[var(--tone-positive)]'
          }`}
        >
          {oracleNotice.text}
        </div>
      )}

      {isLoadingSnapshot && summaries.length === 0 ? (
        <div className="nb-card flex items-center justify-center gap-2 bg-[var(--surface)] p-8 text-sm font-bold">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Loading positions…</span>
        </div>
      ) : filteredSummaries.length === 0 ? (
        <div className="nb-card border-dashed bg-[var(--peach-soft)] p-7 text-center">
          <DoomBloomDuoScene />
          <h2 className="mt-2 text-lg font-extrabold">
            {summaries.length === 0 ? 'No positions yet' : 'No matching positions'}
          </h2>
          <p className="mt-1 text-sm font-medium text-[var(--ink-muted)]">
            {summaries.length === 0
              ? 'Post a take or make a quick call to get started.'
              : 'Try a different filter.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <Link href="/thesis" className="nb-btn bg-[var(--solar)] text-sm no-underline">
              <Rocket className="h-4 w-4" aria-hidden="true" />
              Post Thesis
            </Link>
            <Link href="/doblo" className="nb-btn bg-[var(--bloom)] text-sm no-underline">
              Pick a Bet
            </Link>
          </div>
        </div>
      ) : (
        <ul role="list" className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredSummaries.map((item) => {
            const {
              thesis,
              legs,
              lifecycle,
              investedUsd,
              currentValueUsd,
              pnlUsd,
              pnlPct,
            } = item;
            const status = lifecycleBadge(lifecycle);
            const isDoom = thesis.stance === 'doom';
            const isPositive = pnlUsd >= 0;
            const showZeroPnl =
              lifecycle === 'opening' ||
              lifecycle === 'failed' ||
              (lifecycle === 'closed' && Math.abs(pnlUsd) < 0.005);

            const tradeActionLabel =
              thesis.trade_action === 'APE'
                ? 'APED'
                : thesis.trade_action === 'FADE'
                  ? 'FADED'
                  : 'CREATED';

            const canActAsOwner =
              Boolean(walletAddress) && thesis.user_address === walletAddress;

            return (
              <li key={thesis.id}>
                <article className="nb-card flex h-full flex-col overflow-hidden">
                  <div
                    className={`flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2 ${
                      isDoom ? 'bg-[var(--doom-soft)]' : 'bg-[var(--bloom-soft)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border-[1.5px] border-[var(--border)] px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          isDoom ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                        }`}
                      >
                        {isDoom ? 'DOOM' : 'BLOOM'}
                      </span>
                      <span className="rounded-full border-[1.5px] border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold uppercase">
                        {tradeActionLabel}
                      </span>
                      <span className="text-xs font-bold text-[var(--ink-muted)]">
                        {formatTimeAgo(thesis.created_at)}
                      </span>
                    </div>

                    <span className={`nb-badge shrink-0 ${status.className}`}>
                      {lifecycle === 'opening' && (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      )}
                      {status.label}
                    </span>
                  </div>

                  <div className="flex flex-1 flex-col gap-3.5 p-4 sm:p-5">
                    <header className="flex items-center gap-3">
                      {isDoom ? (
                        <DoomMascot
                          variant="badge"
                          mood={lifecycle === 'failed' ? 'oops' : 'default'}
                          className="h-10 w-10 shrink-0"
                        />
                      ) : (
                        <BloomMascot
                          variant="badge"
                          mood={lifecycle === 'settled' ? 'excited' : 'default'}
                          className="h-10 w-10 shrink-0"
                        />
                      )}

                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-lg font-extrabold leading-tight tracking-tight">
                          {thesis.topic}
                        </h2>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                          <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>
                            {legs.length} {legs.length === 1 ? 'market' : 'markets'}
                          </span>
                          {thesis.trade_tx_sig && (
                            <a
                              href={solanaExplorerTxUrl(thesis.trade_tx_sig)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 font-mono underline"
                            >
                              Tx {truncateAddress(thesis.trade_tx_sig, 4, 4)}
                              <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      </div>
                    </header>

                    {thesis.raw_text && (
                      <p className="line-clamp-2 rounded-xl border border-[var(--border-medium)] bg-[var(--surface-muted)]/50 px-3 py-2 text-xs font-semibold text-[var(--ink-muted)]">
                        &ldquo;{thesis.raw_text}&rdquo;
                      </p>
                    )}

                    <dl className="nb-metric-strip grid grid-cols-3 divide-x divide-[#141414]/12 p-3">
                      <div className="pe-2">
                        <dt className="text-[11px] font-bold text-[var(--ink-muted)]">
                          Value
                        </dt>
                        <dd className="mt-0.5 font-mono text-base font-extrabold tabular-nums sm:text-lg">
                          {lifecycle === 'opening' || lifecycle === 'failed'
                            ? formatUsd(investedUsd)
                            : formatUsd(currentValueUsd)}
                        </dd>
                      </div>

                      <div className="px-2.5">
                        <dt className="text-[11px] font-bold text-[var(--ink-muted)]">
                          Stake
                        </dt>
                        <dd className="mt-0.5 font-mono text-base font-bold tabular-nums text-[var(--ink)]/90 sm:text-lg">
                          {formatUsd(investedUsd)}
                        </dd>
                      </div>

                      <div className="ps-2.5">
                        <dt className="text-[11px] font-bold text-[var(--ink-muted)]">
                          Profit
                        </dt>
                        <dd className="mt-0.5">
                          {lifecycle === 'opening' ? (
                            <span className="text-sm font-bold text-[var(--ink-muted)]">Pending</span>
                          ) : lifecycle === 'failed' ? (
                            <span className="text-sm font-bold tabular-nums">Failed</span>
                          ) : showZeroPnl ? (
                            <span className="font-mono text-base font-extrabold tabular-nums">$0.00</span>
                          ) : (
                            <div className="flex flex-col">
                              <span
                                className={`inline-flex items-center gap-1 font-mono text-base font-extrabold tabular-nums sm:text-lg ${
                                  isPositive ? 'text-[var(--tone-positive)]' : 'text-[var(--tone-danger)]'
                                }`}
                              >
                                {isPositive ? (
                                  <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                ) : (
                                  <TrendingDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                )}
                                {formatSignedUsd(pnlUsd)}
                              </span>
                              <span className="font-mono text-[11px] font-bold tabular-nums text-[var(--ink-muted)]">
                                {pnlPct >= 0 ? '+' : ''}
                                {pnlPct.toFixed(1)}%
                              </span>
                            </div>
                          )}
                        </dd>
                      </div>
                    </dl>

                    {legs.length > 0 && (
                      <ul className="nb-ledger">
                        {legs.map((pos) => {
                          const collateral = Number(pos.collateral_usdc || 0);
                          const shares = Number(pos.shares || 0);
                          const value =
                            pos.status === 'OPEN'
                              ? shares * Number(pos.current_price || 0)
                              : Number(pos.payout_usdc || 0);
                          const legPnl = value - collateral;
                          const fb = legFeedback[pos.id];

                          const canSell =
                            canActAsOwner && pos.status === 'OPEN' && Boolean(pos.market_pda);
                          const canClaim =
                            canActAsOwner &&
                            pos.status === 'WON' &&
                            !pos.claim_tx_sig &&
                            Boolean(pos.market_pda);
                          const canSettle =
                            adminMode &&
                            pos.status === 'OPEN' &&
                            Boolean(pos.market_pda || pos.market_id_hex);

                          return (
                            <li
                              key={pos.id}
                              className="nb-ledger-row space-y-2 p-3 text-xs"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="flex-1 font-bold leading-snug">
                                  {pos.question}
                                </span>
                                <span
                                  className={`shrink-0 rounded-full border border-[var(--border)] px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                                    pos.side === 'YES'
                                      ? 'bg-[var(--bloom)]'
                                      : 'bg-[var(--doom)]'
                                  }`}
                                >
                                  {pos.side}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                                <span className="text-[var(--ink-muted)]">
                                  {formatCents(Number(pos.entry_price))} →{' '}
                                  <strong className="text-[var(--ink)]">
                                    {formatCents(Number(pos.current_price))}
                                  </strong>{' '}
                                  · {shares.toFixed(2)} sh
                                </span>
                                <span
                                  className={`rounded-full border border-[var(--border-medium)] px-2 py-0.5 font-bold ${
                                    legPnl >= 0
                                      ? 'bg-[var(--bloom-soft)] text-[var(--tone-positive)]'
                                      : 'bg-[var(--doom-soft)] text-[var(--tone-danger)]'
                                  }`}
                                >
                                  {formatSignedUsd(legPnl)} · {pos.status}
                                </span>
                              </div>

                              {(canSell || canClaim || canSettle) && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                  {canSell && (
                                    <button
                                      type="button"
                                      disabled={busyLegKeys.has(`${pos.id}:sell`)}
                                      onClick={() => handleSellOrClaimLeg(pos, 'sell')}
                                      className="nb-pill-chip min-h-[30px] bg-[var(--solar)] px-3 text-[11px] font-extrabold hover:bg-[var(--peach)] disabled:opacity-50"
                                    >
                                      {busyLegKeys.has(`${pos.id}:sell`) ? (
                                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                      ) : (
                                        <Coins className="h-3 w-3" aria-hidden="true" />
                                      )}
                                      Sell
                                    </button>
                                  )}

                                  {canClaim && (
                                    <button
                                      type="button"
                                      disabled={busyLegKeys.has(`${pos.id}:claim`)}
                                      onClick={() => handleSellOrClaimLeg(pos, 'claim')}
                                      className="nb-pill-chip min-h-[30px] bg-[var(--bloom)] px-3 text-[11px] font-extrabold hover:bg-[var(--solar)] disabled:opacity-50"
                                    >
                                      {busyLegKeys.has(`${pos.id}:claim`) ? (
                                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                      ) : (
                                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                      )}
                                      Claim {formatUsd(shares)}
                                    </button>
                                  )}

                                  {canSettle && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={
                                          busyLegKeys.has(`${pos.id}:settle:yes`) ||
                                          busyLegKeys.has(`${pos.id}:settle:no`)
                                        }
                                        onClick={() => void handleAdminSettleMarket(pos, 'yes')}
                                        className="nb-pill-chip min-h-[30px] bg-[var(--lilac-soft)] px-2.5 text-[10px] font-extrabold hover:bg-[var(--bloom)] disabled:opacity-50"
                                      >
                                        {busyLegKeys.has(`${pos.id}:settle:yes`) ? (
                                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                        ) : (
                                          <Gavel className="h-3 w-3" aria-hidden="true" />
                                        )}
                                        Settle YES
                                      </button>
                                      <button
                                        type="button"
                                        disabled={
                                          busyLegKeys.has(`${pos.id}:settle:yes`) ||
                                          busyLegKeys.has(`${pos.id}:settle:no`)
                                        }
                                        onClick={() => void handleAdminSettleMarket(pos, 'no')}
                                        className="nb-pill-chip min-h-[30px] bg-[var(--lilac-soft)] px-2.5 text-[10px] font-extrabold hover:bg-[var(--doom)] disabled:opacity-50"
                                      >
                                        {busyLegKeys.has(`${pos.id}:settle:no`) ? (
                                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                        ) : (
                                          <Gavel className="h-3 w-3" aria-hidden="true" />
                                        )}
                                        Settle NO
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}

                              {fb && (
                                <div
                                  role="status"
                                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-bold ${
                                    fb.isError
                                      ? 'bg-[var(--doom-soft)] text-[var(--tone-negative)]'
                                      : 'bg-[var(--bloom-soft)] text-[var(--tone-positive)]'
                                  }`}
                                >
                                  <span>{fb.text}</span>
                                  {fb.txSig && (
                                    <a
                                      href={solanaExplorerTxUrl(fb.txSig)}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-0.5 underline"
                                    >
                                      Tx
                                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                                    </a>
                                  )}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {adminMode && (
                      <AdminPositionDetails thesis={thesis} legs={legs} />
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
