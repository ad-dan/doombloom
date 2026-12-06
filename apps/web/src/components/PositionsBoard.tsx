'use client';

import type { PositionRecord, ThesisRecord } from '@doomorbloom/shared';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Layers,
  Loader2,
  RefreshCw,
  Rocket,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useConnect, useConnection } from 'wagmi';
import { sepolia } from 'wagmi/chains';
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
  polymarketMarketUrl,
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
  adminMode?: boolean;
  isLoadingSnapshot?: boolean;
  onDataUpdated: () => Promise<void>;
}

type StatusFilter = 'all' | 'active' | 'closed';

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
      return { label: 'Refunded', className: 'bg-[var(--doom-soft)]' };
    default:
      return { label: 'Live', className: 'bg-[var(--sky)]' };
  }
}

export function PositionsBoard({
  theses,
  positions,
  adminMode = false,
  isLoadingSnapshot = false,
  onDataUpdated,
}: PositionsBoardProps) {
  const { address, isConnected } = useConnection();
  const { connectors, mutateAsync: connectAsync, isPending: isConnecting } = useConnect();
  const { ensureSiweSession, refreshWallet } = useAppState();

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [adminScope, setAdminScope] = useState<'mine' | 'all'>('mine');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [closeErrorById, setCloseErrorById] = useState<Record<string, string>>({});
  const [closeNotice, setCloseNotice] = useState<string | null>(null);

  const effectiveScope: 'mine' | 'all' =
    adminMode ? (isConnected ? adminScope : 'all') : 'mine';

  const scopedTheses = useMemo(() => {
    if (effectiveScope === 'all') return theses;
    if (!isConnected || !address) return [];
    const normalized = address.toLowerCase();
    return theses.filter((t) => t.user_address.toLowerCase() === normalized);
  }, [address, effectiveScope, isConnected, theses]);

  const summaries = useMemo<ConvictionSummary[]>(
    () => scopedTheses.map((t) => summarizeConviction(t, positions)),
    [positions, scopedTheses],
  );

  const counts = useMemo(() => {
    let active = 0;
    let closed = 0;
    let doomStake = 0;
    let bloomStake = 0;
    for (const s of summaries) {
      if (isActiveConvictionLifecycle(s.lifecycle)) {
        active += 1;
      } else {
        closed += 1;
      }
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
      doomPct,
      bloomPct: totalStanceStake > 0 ? 100 - doomPct : 50,
    };
  }, [summaries]);

  const filteredSummaries = useMemo(() => {
    if (statusFilter === 'active') {
      return summaries.filter((s) => isActiveConvictionLifecycle(s.lifecycle));
    }
    if (statusFilter === 'closed') {
      return summaries.filter((s) => !isActiveConvictionLifecycle(s.lifecycle));
    }
    return summaries;
  }, [statusFilter, summaries]);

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
    const activeTheses = summaries
      .filter((s) => s.lifecycle === 'live' || s.lifecycle === 'partial')
      .map((s) => s.thesis.id);

    setIsRefreshing(true);
    setRefreshError(null);
    try {
      if (activeTheses.length > 0) {
        const results = await Promise.allSettled(
          activeTheses.map(async (id) => {
            const res = await fetch(`/api/backend/api/theses/${id}/refresh`, {
              method: 'POST',
            });
            if (!res.ok) {
              const body = await res.json().catch(() => ({}));
              throw new Error(body?.error || `HTTP ${res.status}`);
            }
          }),
        );
        const failed = results.find((r) => r.status === 'rejected');
        if (failed && failed.status === 'rejected') {
          setRefreshError(
            failed.reason instanceof Error
              ? failed.reason.message
              : 'Some positions could not refresh right now.',
          );
        }
      }
      await onDataUpdated();
    } catch (err) {
      setRefreshError(err instanceof Error ? err.message : 'Failed to refresh positions');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleClosePosition = async (item: ConvictionSummary) => {
    const thesisId = item.thesis.id;
    setClosingId(thesisId);
    setCloseNotice(null);
    setCloseErrorById((prev) => {
      const next = { ...prev };
      delete next[thesisId];
      return next;
    });

    try {
      const token = await ensureSiweSession();
      const res = await fetch(`/api/backend/api/theses/${thesisId}/close`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof json?.error === 'string'
            ? json.error
            : `Failed to close position (HTTP ${res.status})`,
        );
      }

      const fallbackReturnUsd =
        item.openCollateralUsd > 0 ? item.openCollateralUsd : item.investedUsd;
      const payoutUsd = Number(json?.totalPayoutUsd ?? fallbackReturnUsd);
      setConfirmingId(null);
      setCloseNotice(
        `Closed ${item.thesis.topic} · ${formatUsd(payoutUsd)} returned to Wallet.`,
      );
      await Promise.all([onDataUpdated(), refreshWallet()]);
    } catch (err) {
      setCloseErrorById((prev) => ({
        ...prev,
        [thesisId]: err instanceof Error ? err.message : 'Failed to close position',
      }));
    } finally {
      setClosingId(null);
    }
  };

  const handleConnect = async () => {
    const injectedConnector = connectors[0];
    if (!injectedConnector) return;
    await connectAsync({ connector: injectedConnector, chainId: sepolia.id });
  };

  if (!isConnected && !adminMode) {
    return (
      <section className="nb-card bg-[var(--pink-soft)] p-6 text-center sm:p-9">
        <DoomBloomDuoScene />
        <h2 className="mt-3 text-2xl font-extrabold tracking-tight">
          Connect wallet to view positions
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm font-medium text-[var(--ink-muted)]">
          Track every topic you backed, live Polymarket odds, matched legs, and P&amp;L.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => void handleConnect()}
            disabled={isConnecting || connectors.length === 0}
            className="nb-btn bg-[var(--solar)] text-sm"
          >
            <Wallet className="h-4 w-4" aria-hidden="true" />
            {isConnecting ? 'Connecting…' : 'Connect Wallet'}
          </button>
          <Link href="/" className="nb-btn bg-[var(--surface)] text-sm no-underline">
            Explore Invest
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Pastel Summary Strip with Exposure Split */}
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
                  Open Positions
                </span>
                <span className="rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold tabular-nums">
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
                className="flex h-2.5 overflow-hidden rounded-full border-[1.5px] border-[#141414] bg-[var(--surface)]"
                aria-hidden="true"
              >
                <div
                  className="bg-[var(--doom)]"
                  style={{ width: `${counts.doomPct}%` }}
                />
                <div
                  className="border-s border-[#141414] bg-[var(--bloom)]"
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
                Total P&amp;L
              </span>
              <SquiggleTrend
                direction={portfolioTotals.totalPnlUsd >= 0 ? 'up' : 'down'}
                className="h-4 w-7 shrink-0"
              />
            </div>
            <div className="font-display mt-1 flex items-center gap-1.5 text-2xl font-extrabold tabular-nums sm:text-3xl">
              <span>{formatSignedUsd(portfolioTotals.totalPnlUsd)}</span>
            </div>
            <div className="mt-1 inline-flex items-center rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-extrabold tabular-nums">
              {portfolioTotals.totalPnlPct >= 0 ? '+' : ''}
              {portfolioTotals.totalPnlPct.toFixed(1)}% return
            </div>
          </div>
        </div>
      )}

      {/* Filter Pills + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="group"
          aria-label="Filter positions by status"
          className="flex flex-wrap gap-2"
        >
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'active', label: `Active (${counts.active})` },
              { id: 'closed', label: `Closed (${counts.closed})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              aria-pressed={statusFilter === item.id}
              className={`nb-pill-chip min-h-[40px] px-4 ${
                statusFilter === item.id
                  ? 'bg-[var(--solar)]'
                  : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {adminMode && isConnected && (
            <div
              role="group"
              aria-label="Admin position scope"
              className="flex overflow-hidden rounded-full border-2 border-[#141414] bg-[var(--surface)] shadow-[2px_2px_0_#141414]"
            >
              <button
                type="button"
                onClick={() => setAdminScope('mine')}
                aria-pressed={adminScope === 'mine'}
                className={`min-h-[38px] cursor-pointer px-3.5 text-xs font-bold ${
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
                className={`min-h-[38px] cursor-pointer border-s-2 border-[#141414] px-3.5 text-xs font-bold ${
                  adminScope === 'all'
                    ? 'bg-[var(--sky)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                All Users
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={isRefreshing || summaries.length === 0}
            className="nb-pill-chip min-h-[40px] bg-[var(--surface)] px-4 hover:bg-[var(--sky-soft)] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isRefreshing ? 'Refreshing…' : 'Refresh Odds'}
          </button>
        </div>
      </div>

      {closeNotice && (
        <div
          aria-live="polite"
          className="nb-pop flex items-center gap-2.5 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] px-4 py-3 text-sm font-bold shadow-[2px_2px_0_#141414]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{closeNotice}</span>
        </div>
      )}

      {refreshError && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-4 py-2.5 text-sm font-bold text-[#7f1d1d]"
        >
          {refreshError}
        </div>
      )}

      {/* Positions Grid */}
      {isLoadingSnapshot && summaries.length === 0 ? (
        <div className="nb-card flex flex-col items-center justify-center gap-2 bg-[var(--lilac-soft)] p-8 text-sm font-bold">
          <div className="mascot-float">
            <BloomMascot variant="badge" className="h-12 w-12" />
          </div>
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading positions…</span>
          </div>
        </div>
      ) : filteredSummaries.length === 0 ? (
        <div className="nb-card border-dashed bg-[var(--peach-soft)] p-7 text-center">
          <DoomBloomDuoScene />
          <h2 className="mt-2 text-lg font-extrabold">
            {summaries.length === 0 ? 'No positions yet' : `No ${statusFilter} positions`}
          </h2>
          <p className="mt-1 text-sm font-medium text-[var(--ink-muted)]">
            {summaries.length === 0
              ? 'Pick a topic on Invest to open your first position.'
              : 'Switch filters above or open a new position.'}
          </p>
          <div className="mt-4">
            <Link href="/" className="nb-btn bg-[var(--solar)] text-sm no-underline">
              <Rocket className="h-4 w-4" aria-hidden="true" />
              Open a Position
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
              openCollateralUsd,
              currentValueUsd,
              pnlUsd,
              pnlPct,
            } = item;
            const closeReturnUsd = openCollateralUsd > 0 ? openCollateralUsd : investedUsd;
            const status = lifecycleBadge(lifecycle);
            const isDoom = thesis.stance === 'doom';
            const isPositive = pnlUsd >= 0;
            const isOwner =
              Boolean(isConnected && address) &&
              thesis.user_address.toLowerCase() === address!.toLowerCase();
            const canClose =
              isOwner && (lifecycle === 'live' || lifecycle === 'partial');
            const isConfirming = confirmingId === thesis.id;
            const isClosing = closingId === thesis.id;
            const closeError = closeErrorById[thesis.id];
            const showZeroPnl =
              lifecycle === 'opening' ||
              lifecycle === 'failed' ||
              (lifecycle === 'closed' && Math.abs(pnlUsd) < 0.005);

            // Weighted implied odds across legs
            const weightedOdds = (() => {
              if (legs.length === 0) return null;
              let totalWeight = 0;
              let entrySum = 0;
              let currSum = 0;
              for (const leg of legs) {
                const w = Number(leg.collateral_usdc || 0) || 1;
                totalWeight += w;
                entrySum += Number(leg.entry_price || 0) * w;
                currSum += Number(leg.current_price || 0) * w;
              }
              if (totalWeight <= 0) return null;
              return {
                entry: entrySum / totalWeight,
                current: currSum / totalWeight,
              };
            })();

            return (
              <li key={thesis.id}>
                <article className="nb-card flex h-full flex-col overflow-hidden">
                  {/* Stance Top Banner Strip */}
                  <div
                    className={`flex items-center justify-between gap-2 border-b-2 border-[#141414] px-4 py-2 ${
                      isDoom ? 'bg-[var(--doom-soft)]' : 'bg-[var(--bloom-soft)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-full border-[1.5px] border-[#141414] px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          isDoom ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                        }`}
                      >
                        {isDoom ? 'DOOM' : 'BLOOM'}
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
                    {/* Title Header */}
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
                        {legs.length > 0 && (
                          <div className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                            <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>
                              {legs.length} Polymarket {legs.length === 1 ? 'leg' : 'legs'}
                            </span>
                          </div>
                        )}
                      </div>
                    </header>

                    {/* Clean Metrics Well */}
                    <dl className="grid grid-cols-3 divide-x-2 divide-[#141414]/15 rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/55 p-3">
                      <div className="pe-2">
                        <dt className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                          Value
                        </dt>
                        <dd className="mt-0.5 text-base font-extrabold tabular-nums sm:text-lg">
                          {lifecycle === 'opening' || lifecycle === 'failed'
                            ? formatUsd(investedUsd)
                            : formatUsd(currentValueUsd)}
                        </dd>
                      </div>

                      <div className="px-2.5">
                        <dt className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                          Stake
                        </dt>
                        <dd className="mt-0.5 text-base font-bold tabular-nums text-[var(--ink)]/90 sm:text-lg">
                          {formatUsd(investedUsd)}
                        </dd>
                      </div>

                      <div className="ps-2.5">
                        <dt className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                          {lifecycle === 'live' || lifecycle === 'partial' ? 'Mark P&L' : 'P&L'}
                        </dt>
                        <dd className="mt-0.5">
                          {lifecycle === 'opening' ? (
                            <span className="text-sm font-bold text-[var(--ink-muted)]">Pending</span>
                          ) : lifecycle === 'failed' ? (
                            <span className="text-sm font-bold tabular-nums">Refunded</span>
                          ) : showZeroPnl ? (
                            <span className="text-base font-extrabold tabular-nums">$0.00</span>
                          ) : (
                            <div className="flex flex-col">
                              <span
                                className={`inline-flex items-center gap-1 text-base font-extrabold tabular-nums sm:text-lg ${
                                  isPositive ? 'text-[#14532d]' : 'text-[#991b1b]'
                                }`}
                              >
                                {isPositive ? (
                                  <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                ) : (
                                  <TrendingDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                )}
                                {formatSignedUsd(pnlUsd)}
                              </span>
                              <span className="text-[11px] font-bold tabular-nums text-[var(--ink-muted)]">
                                {pnlPct >= 0 ? '+' : ''}
                                {pnlPct.toFixed(1)}%
                              </span>
                            </div>
                          )}
                        </dd>
                      </div>
                    </dl>

                    {/* Implied Odds Progress Bar */}
                    {weightedOdds && lifecycle !== 'failed' && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
                          <span className="text-[var(--ink-muted)]">
                            Avg Odds: {formatCents(weightedOdds.entry)} →{' '}
                            <strong className="text-[var(--ink)]">
                              {formatCents(weightedOdds.current)}
                            </strong>
                          </span>
                          <span
                            className={`rounded-full border border-[#141414] px-2 py-0.5 text-[10px] font-extrabold ${
                              weightedOdds.current >= weightedOdds.entry
                                ? 'bg-[var(--bloom-soft)]'
                                : 'bg-[var(--doom-soft)]'
                            }`}
                          >
                            {Math.round(weightedOdds.current * 100)}% implied
                          </span>
                        </div>
                        <div className="h-2.5 overflow-hidden rounded-full border-[1.5px] border-[#141414] bg-[var(--surface-muted)]">
                          <div
                            className={`h-full transition-[width] duration-300 ${
                              weightedOdds.current >= weightedOdds.entry
                                ? 'bg-[var(--bloom)]'
                                : 'bg-[var(--doom)]'
                            }`}
                            style={{
                              width: `${Math.max(4, Math.min(100, weightedOdds.current * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {/* User-Visible Matched Polymarket Legs Disclosure */}
                    {legs.length > 0 && (
                      <details className="nb-details rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/45 px-3 py-2">
                        <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-extrabold text-[var(--ink)]">
                          <ChevronRight
                            className="nb-details-chevron h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            Matched Polymarket Bets ({legs.length})
                          </span>
                        </summary>

                        <ul role="list" className="mt-2.5 space-y-2 border-t border-[#141414]/15 pt-2.5">
                          {legs.map((leg) => {
                            const legCurrPct = Math.max(
                              3,
                              Math.min(100, Number(leg.current_price || 0) * 100),
                            );
                            return (
                              <li
                                key={leg.id}
                                className="rounded-xl border border-[#141414]/40 bg-[var(--surface)] p-2.5 text-xs"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <a
                                    href={polymarketMarketUrl(leg.market_slug)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex flex-1 items-start gap-1 font-bold leading-snug text-[var(--ink)] underline decoration-1"
                                  >
                                    <span>{leg.question}</span>
                                    <ArrowUpRight className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                                  </a>
                                  <span
                                    className={`shrink-0 rounded-full border border-[#141414] px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                                      leg.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                                    }`}
                                  >
                                    {leg.side}
                                  </span>
                                </div>

                                <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] font-semibold text-[var(--ink-muted)] tabular-nums">
                                  <span>
                                    {formatCents(Number(leg.entry_price))} →{' '}
                                    {formatCents(Number(leg.current_price))}
                                  </span>
                                  <span>{formatUsd(Number(leg.collateral_usdc || 0))}</span>
                                </div>

                                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                                  <div
                                    className={`h-full ${
                                      leg.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                                    }`}
                                    style={{ width: `${legCurrPct}%` }}
                                  />
                                </div>

                                {leg.rationale && (
                                  <p className="mt-1.5 text-[11px] font-medium leading-snug text-[var(--ink-muted)]">
                                    {leg.rationale}
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </details>
                    )}

                    {canClose && (
                      <footer className="mt-auto space-y-2 pt-1">
                        {!isConfirming ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmingId(thesis.id);
                              setCloseErrorById((prev) => {
                                const next = { ...prev };
                                delete next[thesis.id];
                                return next;
                              });
                            }}
                            disabled={closingId !== null}
                            className="nb-btn min-h-[42px] w-full bg-[var(--surface)] text-xs hover:bg-[var(--solar)]"
                          >
                            Close Position
                          </button>
                        ) : (
                          <div className="nb-pop space-y-2 rounded-2xl border-2 border-[#141414] bg-[var(--solar-soft)] p-3">
                            <p className="text-xs font-bold">
                              Close {thesis.topic} and return {formatUsd(closeReturnUsd)} to Wallet?
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => void handleClosePosition(item)}
                                disabled={isClosing}
                                className="nb-btn min-h-[38px] flex-1 bg-[var(--solar)] text-xs"
                              >
                                {isClosing ? (
                                  <>
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                    Closing…
                                  </>
                                ) : (
                                  `Confirm · Return ${formatUsd(closeReturnUsd)}`
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmingId(null)}
                                disabled={isClosing}
                                className="nb-btn min-h-[38px] bg-[var(--surface)] text-xs"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}

                        {closeError && (
                          <div
                            role="alert"
                            className="rounded-xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]"
                          >
                            {closeError}
                          </div>
                        )}
                      </footer>
                    )}

                    {adminMode && (
                      <AdminPositionDetails
                        thesis={thesis}
                        legs={legs}
                        onDataUpdated={onDataUpdated}
                      />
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
