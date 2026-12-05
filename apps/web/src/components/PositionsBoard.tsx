'use client';

import type { PositionRecord, ThesisRecord } from '@doomorbloom/shared';
import {
  CheckCircle2,
  Flame,
  Loader2,
  RefreshCw,
  Rocket,
  Sprout,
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
  formatSignedUsd,
  formatTimeAgo,
  formatUsd,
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
      return { label: 'Partially Settled', className: 'bg-[var(--solar)]' };
    case 'closed':
      return { label: 'Closed', className: 'bg-[var(--surface-muted)]' };
    case 'settled':
      return { label: 'Settled', className: 'bg-[var(--surface-muted)]' };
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
    for (const s of summaries) {
      if (isActiveConvictionLifecycle(s.lifecycle)) {
        active += 1;
      } else {
        closed += 1;
      }
    }
    return { all: summaries.length, active, closed };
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
        `Closed ${item.thesis.topic} (${item.thesis.stance.toUpperCase()}) · ${formatUsd(payoutUsd)} returned to your Wallet.`,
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
      <section className="nb-card p-6 text-center sm:p-10">
        <Wallet className="mx-auto h-10 w-10" aria-hidden="true" />
        <h2 className="mt-3 text-2xl font-bold">Connect your wallet to view positions</h2>
        <p className="mx-auto mt-2 max-w-md text-sm font-medium text-[var(--ink-muted)]">
          See every topic you have backed, your current position value, and your live P&amp;L.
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
          <Link href="/" className="nb-btn bg-white text-sm no-underline">
            Explore Invest
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary Strip */}
      {summaries.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="nb-card bg-[var(--surface)] p-4">
            <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
              Active Position Value
            </div>
            <div className="mt-1 font-mono text-2xl font-bold">
              {formatUsd(portfolioTotals.activeValueUsd)}
            </div>
            <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
              Stake in open positions: {formatUsd(portfolioTotals.activeStakeUsd)}
            </p>
          </div>

          <div className="nb-card bg-[var(--surface-muted)] p-4">
            <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
              Open Positions
            </div>
            <div className="mt-1 font-mono text-2xl font-bold">
              {portfolioTotals.activeCount}
            </div>
            <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
              {counts.closed} closed · {counts.all} total
            </p>
          </div>

          <div
            className={`nb-card p-4 ${
              portfolioTotals.totalPnlUsd >= 0
                ? 'bg-[var(--bloom-soft)]'
                : 'bg-[var(--doom-soft)]'
            }`}
          >
            <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
              Total P&amp;L
            </div>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-2xl font-bold">
              {portfolioTotals.totalPnlUsd >= 0 ? (
                <TrendingUp className="h-5 w-5 shrink-0" aria-hidden="true" />
              ) : (
                <TrendingDown className="h-5 w-5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {formatSignedUsd(portfolioTotals.totalPnlUsd)} (
                {portfolioTotals.totalPnlPct >= 0 ? '+' : ''}
                {portfolioTotals.totalPnlPct.toFixed(1)}%)
              </span>
            </div>
            <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
              Across active &amp; closed positions
            </p>
          </div>
        </div>
      )}

      {/* Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
              className={`min-h-[44px] cursor-pointer border-3 border-[#111111] px-3.5 py-2 text-xs font-bold transition-transform ${
                statusFilter === item.id
                  ? 'bg-[var(--solar)] shadow-[3px_3px_0_#111111]'
                  : 'bg-white hover:bg-[var(--surface-muted)]'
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
              className="flex border-3 border-[#111111] bg-white"
            >
              <button
                type="button"
                onClick={() => setAdminScope('mine')}
                aria-pressed={adminScope === 'mine'}
                className={`min-h-[40px] cursor-pointer px-3 py-1.5 text-xs font-bold ${
                  adminScope === 'mine'
                    ? 'bg-[var(--sky)]'
                    : 'bg-white hover:bg-[var(--surface-muted)]'
                }`}
              >
                My Wallet
              </button>
              <button
                type="button"
                onClick={() => setAdminScope('all')}
                aria-pressed={adminScope === 'all'}
                className={`min-h-[40px] cursor-pointer border-l-3 border-[#111111] px-3 py-1.5 text-xs font-bold ${
                  adminScope === 'all'
                    ? 'bg-[var(--sky)]'
                    : 'bg-white hover:bg-[var(--surface-muted)]'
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
            className="nb-btn bg-white text-xs"
          >
            <RefreshCw
              className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isRefreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {closeNotice && (
        <div
          aria-live="polite"
          className="flex items-center gap-2 border-3 border-[#111111] bg-[var(--bloom-soft)] px-4 py-3 text-sm font-bold"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{closeNotice}</span>
        </div>
      )}

      {refreshError && (
        <div
          role="alert"
          className="border-3 border-[#111111] bg-[var(--doom-soft)] px-4 py-2.5 text-sm font-bold text-[#7f1d1d]"
        >
          {refreshError}
        </div>
      )}

      {/* Position Cards Grid */}
      {isLoadingSnapshot && summaries.length === 0 ? (
        <div className="nb-card flex items-center justify-center gap-2 p-8 text-sm font-bold text-[var(--ink-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading your positions…
        </div>
      ) : filteredSummaries.length === 0 ? (
        <div className="nb-card border-dashed bg-[var(--surface-muted)] p-8 text-center">
          <h2 className="text-lg font-bold">
            {summaries.length === 0
              ? 'No positions yet'
              : `No ${statusFilter} positions`}
          </h2>
          <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)]">
            {summaries.length === 0
              ? 'Back a topic on Invest to open your first position.'
              : 'Switch the status filter above or open a new position on Invest.'}
          </p>
          <div className="mt-4">
            <Link href="/" className="nb-btn bg-[var(--solar)] text-sm no-underline">
              <Rocket className="h-4 w-4" aria-hidden="true" />
              Open a Position
            </Link>
          </div>
        </div>
      ) : (
        <ul role="list" className="grid grid-cols-1 gap-5 md:grid-cols-2">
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

            return (
              <li key={thesis.id}>
                <article className="nb-card nb-position-card flex h-full flex-col gap-4 p-5">
                  <header className="space-y-2 border-b-2 border-[#111111] pb-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-xl font-bold leading-snug tracking-tight">
                        {thesis.topic}
                      </h2>
                      <span className={`nb-badge shrink-0 font-mono ${status.className}`}>
                        {lifecycle === 'opening' && (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        )}
                        {status.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span
                        className={`nb-badge ${
                          isDoom ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                        }`}
                      >
                        {isDoom ? (
                          <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Sprout className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {isDoom ? 'DOOM · Bearish' : 'BLOOM · Bullish'}
                      </span>
                      <span className="font-medium text-[var(--ink-muted)]">
                        {formatTimeAgo(thesis.created_at)}
                      </span>
                    </div>
                  </header>

                  <dl className="nb-position-metrics">
                    <div className="nb-card-sm bg-[var(--surface-muted)] p-3.5">
                      <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--ink-muted)]">
                        Position
                      </dt>
                      <dd className="mt-1">
                        <div className="font-mono text-xl font-bold">
                          {lifecycle === 'opening' || lifecycle === 'failed'
                            ? formatUsd(investedUsd)
                            : formatUsd(currentValueUsd)}
                        </div>
                        <div className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">
                          {lifecycle === 'opening'
                            ? 'Opening position…'
                            : lifecycle === 'failed'
                              ? 'Refunded to Wallet'
                              : lifecycle === 'closed'
                                ? `Stake ${formatUsd(investedUsd)} · Returned to Wallet`
                                : lifecycle === 'settled'
                                  ? `Stake ${formatUsd(investedUsd)} · Paid to Wallet`
                                  : lifecycle === 'partial'
                                    ? `Stake ${formatUsd(investedUsd)} · Settling`
                                    : `Stake ${formatUsd(investedUsd)}`}
                        </div>
                      </dd>
                    </div>

                    <div
                      className={`nb-card-sm p-3.5 ${
                        lifecycle === 'opening' ||
                        lifecycle === 'failed' ||
                        (lifecycle === 'closed' && Math.abs(pnlUsd) < 0.005)
                          ? 'bg-white'
                          : isPositive
                            ? 'bg-[var(--bloom-soft)]'
                            : 'bg-[var(--doom-soft)]'
                      }`}
                    >
                      <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--ink-muted)]">
                        {lifecycle === 'live' || lifecycle === 'partial' ? 'Visual P&L' : 'P&L'}
                      </dt>
                      <dd className="mt-1">
                        {lifecycle === 'opening' ? (
                          <>
                            <div className="font-mono text-xl font-bold text-[var(--ink-muted)]">
                              Pending
                            </div>
                            <div className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">
                              Live once opened
                            </div>
                          </>
                        ) : lifecycle === 'failed' ? (
                          <>
                            <div className="font-mono text-xl font-bold">$0.00</div>
                            <div className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">
                              No loss · Returned
                            </div>
                          </>
                        ) : lifecycle === 'closed' && Math.abs(pnlUsd) < 0.005 ? (
                          <>
                            <div className="font-mono text-xl font-bold">$0.00</div>
                            <div className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">
                              Stake returned
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex items-center gap-1.5 font-mono text-xl font-bold">
                              {isPositive ? (
                                <TrendingUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                              ) : (
                                <TrendingDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                              )}
                              <span>{formatSignedUsd(pnlUsd)}</span>
                            </div>
                            <div className="mt-0.5 font-mono text-xs font-bold">
                              {pnlPct >= 0 ? '+' : ''}
                              {pnlPct.toFixed(1)}%
                            </div>
                          </>
                        )}
                      </dd>
                    </div>
                  </dl>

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
                          className="nb-btn w-full bg-white text-sm hover:bg-[var(--solar)]"
                        >
                          Close Position
                        </button>
                      ) : (
                        <div className="space-y-2.5 border-2 border-[#111111] bg-[var(--surface-muted)] p-3">
                          <p className="text-xs font-bold">
                            Close {thesis.topic} and return your {formatUsd(closeReturnUsd)} stake
                            to your Wallet? P&amp;L is visual only.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => void handleClosePosition(item)}
                              disabled={isClosing}
                              className="nb-btn flex-1 bg-[var(--solar)] text-xs"
                            >
                              {isClosing ? (
                                <>
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                  Closing…
                                </>
                              ) : (
                                `Confirm Close · Return ${formatUsd(closeReturnUsd)}`
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingId(null)}
                              disabled={isClosing}
                              className="nb-btn bg-white text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {closeError && (
                        <div
                          role="alert"
                          className="border-2 border-[#111111] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]"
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
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
