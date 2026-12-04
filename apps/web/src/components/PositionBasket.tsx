'use client';

import type { PositionRecord, ThesisRecord } from '@doomorbloom/shared';
import {
  ArrowUpRight,
  CheckCircle2,
  FastForward,
  Loader2,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useConnection } from 'wagmi';
import {
  etherscanTxUrl,
  formatCents,
  formatSignedUsd,
  formatUsd,
  polymarketMarketUrl,
  truncateHex,
} from '@/lib/format';

interface PositionBasketProps {
  theses: ThesisRecord[];
  activeThesis: ThesisRecord | null;
  onSelectThesis: (thesisId: string) => void;
  positions: PositionRecord[];
  adminMode?: boolean;
  onDataUpdated: () => Promise<void>;
}

interface SettleResultBanner {
  positionId: string;
  won: boolean;
  payoutUsdc: number;
  settlementTxHash: string;
  reputationTxHash: string | null;
}

export function PositionBasket({
  theses,
  activeThesis,
  onSelectThesis,
  positions,
  adminMode = false,
  onDataUpdated,
}: PositionBasketProps) {
  const { address, isConnected } = useConnection();
  const [myWalletOnly, setMyWalletOnly] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [settleBanner, setSettleBanner] = useState<SettleResultBanner | null>(null);

  const visibleTheses = useMemo(() => {
    if (!myWalletOnly || !address) return theses;
    return theses.filter((t) => t.user_address.toLowerCase() === address.toLowerCase());
  }, [address, myWalletOnly, theses]);

  const effectiveThesis = useMemo(() => {
    if (visibleTheses.length === 0) return null;
    if (activeThesis && visibleTheses.some((t) => t.id === activeThesis.id)) {
      return activeThesis;
    }
    return visibleTheses[0];
  }, [activeThesis, visibleTheses]);

  const thesisPositions = useMemo(() => {
    if (!effectiveThesis) return [];
    return positions.filter((p) => p.thesis_id === effectiveThesis.id);
  }, [effectiveThesis, positions]);

  const summary = useMemo(() => {
    let totalCollateral = 0;
    let totalCurrentValue = 0;

    for (const pos of thesisPositions) {
      totalCollateral += Number(pos.collateral_usdc || 0);
      if (pos.status === 'OPEN') {
        totalCurrentValue += Number(pos.shares || 0) * Number(pos.current_price || 0);
      } else {
        totalCurrentValue += Number(pos.payout_usdc || 0);
      }
    }

    const totalPnl = totalCurrentValue - totalCollateral;
    const pnlPct = totalCollateral > 0 ? (totalPnl / totalCollateral) * 100 : 0;

    return { totalCollateral, totalCurrentValue, totalPnl, pnlPct };
  }, [thesisPositions]);

  const handleRefreshOdds = async () => {
    if (!effectiveThesis) return;
    setIsRefreshing(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/backend/api/theses/${effectiveThesis.id}/refresh`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || `Refresh failed (HTTP ${res.status})`);
      }
      await onDataUpdated();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to refresh live prices');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSettle = async (pos: PositionRecord, mode: 'auto' | 'win' | 'lose') => {
    setSettlingId(pos.id);
    setActionError(null);
    try {
      const payload =
        mode === 'auto'
          ? {}
          : {
              winningOutcomeIsYes:
                mode === 'win' ? pos.side === 'YES' : pos.side !== 'YES',
            };

      const res = await fetch(`/api/backend/api/positions/${pos.id}/settle`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || `Settlement failed (HTTP ${res.status})`);
      }

      setSettleBanner({
        positionId: pos.id,
        won: Boolean(json.won),
        payoutUsdc: Number(json.payoutUsdc ?? 0),
        settlementTxHash: String(json.settlementTxHash ?? ''),
        reputationTxHash: json.reputationTxHash ? String(json.reputationTxHash) : null,
      });
      await onDataUpdated();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Settlement failed');
    } finally {
      setSettlingId(null);
    }
  };

  return (
    <section aria-labelledby="portfolio-heading" className="nb-card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b-3 border-[#111111] pb-4">
        <div>
          <h2 id="portfolio-heading" className="text-2xl font-bold tracking-tight">
            Conviction Baskets
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Live Polymarket pricing, position shares, and unrealized P&amp;L across your baskets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isConnected && (
            <div className="flex border-2 border-[#111111] bg-white" role="group" aria-label="Filter baskets">
              <button
                type="button"
                onClick={() => setMyWalletOnly(false)}
                aria-pressed={!myWalletOnly}
                className={`cursor-pointer px-3 py-2 text-xs font-bold ${
                  !myWalletOnly ? 'bg-[var(--solar)]' : 'bg-white hover:bg-[var(--surface-muted)]'
                }`}
              >
                All Baskets
              </button>
              <button
                type="button"
                onClick={() => setMyWalletOnly(true)}
                aria-pressed={myWalletOnly}
                className={`flex cursor-pointer items-center gap-1 border-l-2 border-[#111111] px-3 py-2 text-xs font-bold ${
                  myWalletOnly ? 'bg-[var(--solar)]' : 'bg-white hover:bg-[var(--surface-muted)]'
                }`}
              >
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                My Wallet Only
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleRefreshOdds}
            disabled={!effectiveThesis || isRefreshing}
            className="nb-btn bg-[var(--solar)] text-sm"
          >
            <RefreshCw
              className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isRefreshing ? 'Refreshing…' : 'Refresh Prices'}
          </button>
        </div>
      </div>

      {/* Thesis Selector */}
      {visibleTheses.length > 0 ? (
        <div
          className="mb-4 flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Select conviction basket"
        >
          {visibleTheses.map((t) => {
            const selected = effectiveThesis?.id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectThesis(t.id)}
                aria-pressed={selected}
                className={`cursor-pointer border-2 border-[#111111] px-3 py-1.5 text-xs font-bold transition-colors ${
                  selected
                    ? t.stance === 'doom'
                      ? 'bg-[var(--doom)] shadow-[3px_3px_0_#111111]'
                      : 'bg-[var(--bloom)] shadow-[3px_3px_0_#111111]'
                    : 'bg-white hover:bg-[var(--surface-muted)]'
                }`}
              >
                {t.topic} · {t.stance.toUpperCase()}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mb-4 border-2 border-dashed border-[#111111] bg-[var(--surface-muted)] p-5 text-center text-sm font-medium text-[var(--ink-muted)]">
          {myWalletOnly
            ? 'No baskets found for your connected wallet yet. Switch to "All Baskets" or create one on Invest.'
            : 'No baskets recorded yet.'}
        </div>
      )}

      {/* Summary Cards */}
      {effectiveThesis && (
        <div
          className={`mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3 ${
            adminMode ? 'lg:grid-cols-4' : ''
          }`}
        >
          <div className="nb-card-sm bg-[var(--surface-muted)] p-3.5">
            <div className="text-xs font-bold uppercase text-[var(--ink-muted)]">Invested</div>
            <div className="mt-1 font-mono text-xl font-bold">
              {formatUsd(summary.totalCollateral)}
            </div>
          </div>

          <div className="nb-card-sm bg-[var(--surface-muted)] p-3.5">
            <div className="text-xs font-bold uppercase text-[var(--ink-muted)]">Current Value</div>
            <div className="mt-1 font-mono text-xl font-bold">
              {formatUsd(summary.totalCurrentValue)}
            </div>
          </div>

          <div
            className={`nb-card-sm p-3.5 ${
              summary.totalPnl >= 0 ? 'bg-[var(--bloom-soft)]' : 'bg-[var(--doom-soft)]'
            }`}
          >
            <div className="text-xs font-bold uppercase text-[var(--ink-muted)]">Net P&amp;L</div>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-xl font-bold">
              {summary.totalPnl >= 0 ? (
                <TrendingUp className="h-5 w-5" aria-hidden="true" />
              ) : (
                <TrendingDown className="h-5 w-5" aria-hidden="true" />
              )}
              <span>
                {formatSignedUsd(summary.totalPnl)} ({summary.pnlPct >= 0 ? '+' : ''}
                {summary.pnlPct.toFixed(1)}%)
              </span>
            </div>
          </div>

          {adminMode && (
            <div className="nb-card-sm bg-white p-3.5 text-xs">
              <div className="font-bold uppercase text-[var(--ink-muted)]">On-Chain Proofs</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono">
                {effectiveThesis.deposit_tx_hash ? (
                  <a
                    href={etherscanTxUrl(effectiveThesis.deposit_tx_hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 border border-[#111111] bg-[var(--surface-muted)] px-1.5 py-0.5 font-bold underline"
                  >
                    Deposit
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="inline-flex items-center border border-[#111111] bg-[var(--surface-muted)] px-1.5 py-0.5 font-bold">
                    Wallet USD
                  </span>
                )}
                {effectiveThesis.swap_tx_hash && (
                  <a
                    href={etherscanTxUrl(effectiveThesis.swap_tx_hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 border border-[#111111] bg-[var(--sky)] px-1.5 py-0.5 font-bold underline"
                  >
                    Uniswap
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
                {effectiveThesis.position_tx_hash && (
                  <a
                    href={etherscanTxUrl(effectiveThesis.position_tx_hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 border border-[#111111] bg-[var(--bloom)] px-1.5 py-0.5 font-bold underline"
                  >
                    OpenPos
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Settlement Banner (Admin Mode) / Errors */}
      <div aria-live="polite" className="mb-4 space-y-2">
        {adminMode && settleBanner && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-[#111111] bg-[var(--bloom-soft)] px-3.5 py-2.5 text-sm font-bold">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Position settled →{' '}
                {settleBanner.won
                  ? `WON ${formatUsd(settleBanner.payoutUsdc)} (credited to Wallet)`
                  : 'LOST ($0.00)'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              {settleBanner.settlementTxHash && (
                <a
                  href={etherscanTxUrl(settleBanner.settlementTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 border border-[#111111] bg-white px-2 py-0.5 underline"
                >
                  Settle Tx: {truncateHex(settleBanner.settlementTxHash)}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
              {settleBanner.reputationTxHash && (
                <a
                  href={etherscanTxUrl(settleBanner.reputationTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 border border-[#111111] bg-[var(--solar)] px-2 py-0.5 underline"
                >
                  ERC-8004 Rep Tx: {truncateHex(settleBanner.reputationTxHash)}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        )}
        {actionError && (
          <div
            role="alert"
            className="border-2 border-[#111111] bg-[var(--doom-soft)] px-3.5 py-2.5 text-sm font-bold text-[#7f1d1d]"
          >
            {actionError}
          </div>
        )}
      </div>

      {/* Responsive Table */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby="basket-table-caption"
        className="nb-table-wrapper"
      >
        <table className="nb-table">
          <caption id="basket-table-caption" className="visually-hidden">
            Prediction market positions and profit and loss
          </caption>
          <thead>
            <tr>
              <th scope="col">Market</th>
              <th scope="col">Pick</th>
              <th scope="col">Entry</th>
              <th scope="col">Current</th>
              <th scope="col">Size</th>
              <th scope="col">P&amp;L</th>
              <th scope="col">Status</th>
              {adminMode && <th scope="col">Demo Settle</th>}
            </tr>
          </thead>
          <tbody>
            {thesisPositions.length === 0 ? (
              <tr>
                <td
                  colSpan={adminMode ? 8 : 7}
                  className="py-8 text-center text-sm font-medium text-[var(--ink-muted)]"
                >
                  {effectiveThesis
                    ? 'Positions are being prepared for this basket. Check back in a moment.'
                    : 'Select or create a basket to see holdings.'}
                </td>
              </tr>
            ) : (
              thesisPositions.map((pos) => {
                const collateral = Number(pos.collateral_usdc || 0);
                const shares = Number(pos.shares || 0);
                const value =
                  pos.status === 'OPEN'
                    ? shares * Number(pos.current_price || 0)
                    : Number(pos.payout_usdc || 0);
                const pnl = value - collateral;
                const pnlPct = collateral > 0 ? (pnl / collateral) * 100 : 0;
                const isSettling = settlingId === pos.id;

                return (
                  <tr key={pos.id}>
                    <th scope="row" className="min-w-[230px]">
                      <a
                        href={polymarketMarketUrl(pos.market_slug)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-start gap-1 text-sm font-bold underline decoration-2 hover:bg-[var(--solar)]"
                      >
                        <span>{pos.question}</span>
                        <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </a>
                      <p className="mt-1 text-xs font-normal text-[var(--ink-muted)]">
                        {pos.rationale}
                      </p>
                      {adminMode && pos.onchain_position_id !== null && (
                        <span className="mt-1 inline-block font-mono text-[11px] text-[var(--ink-muted)]">
                          On-chain ID #{pos.onchain_position_id}
                        </span>
                      )}
                    </th>

                    <td data-label="Pick">
                      <span
                        className={`nb-badge font-mono ${
                          pos.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                        }`}
                      >
                        {pos.side}
                      </span>
                    </td>

                    <td data-label="Entry" className="font-mono text-sm font-bold">
                      {formatCents(Number(pos.entry_price))}
                    </td>

                    <td data-label="Current" className="font-mono text-sm font-bold">
                      {formatCents(Number(pos.current_price))}
                    </td>

                    <td data-label="Size" className="font-mono text-xs">
                      <div className="font-bold">{formatUsd(collateral)}</div>
                      <div className="text-[var(--ink-muted)]">{shares.toFixed(2)} sh</div>
                    </td>

                    <td data-label="P&L" className="font-mono text-xs font-bold">
                      <span
                        className={`inline-block border border-[#111111] px-1.5 py-0.5 ${
                          pnl >= 0 ? 'bg-[var(--bloom-soft)]' : 'bg-[var(--doom-soft)]'
                        }`}
                      >
                        {formatSignedUsd(pnl)} ({pnlPct >= 0 ? '+' : ''}
                        {pnlPct.toFixed(1)}%)
                      </span>
                    </td>

                    <td data-label="Status">
                      <span
                        className={`nb-badge font-mono ${
                          pos.status === 'WON'
                            ? 'bg-[var(--bloom)]'
                            : pos.status === 'LOST'
                              ? 'bg-[var(--doom)]'
                              : 'bg-[var(--sky)]'
                        }`}
                      >
                        {pos.status}
                      </span>
                      {adminMode && pos.settlement_tx_hash && (
                        <div className="mt-1">
                          <a
                            href={etherscanTxUrl(pos.settlement_tx_hash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 font-mono text-[11px] font-bold underline"
                          >
                            {truncateHex(pos.settlement_tx_hash)}
                            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                          </a>
                        </div>
                      )}
                    </td>

                    {adminMode && (
                      <td data-label="Demo Settle">
                        {pos.status === 'OPEN' ? (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleSettle(pos, 'auto')}
                              disabled={isSettling}
                              className="cursor-pointer border-2 border-[#111111] bg-[var(--solar)] px-2 py-1 text-xs font-bold shadow-[2px_2px_0_#111111] disabled:opacity-50"
                            >
                              {isSettling ? (
                                <Loader2 className="inline h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <FastForward className="mr-1 inline h-3 w-3" aria-hidden="true" />
                              )}
                              Settle
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSettle(pos, 'win')}
                              disabled={isSettling}
                              className="cursor-pointer border-2 border-[#111111] bg-[var(--bloom)] px-2 py-1 text-xs font-bold disabled:opacity-50"
                            >
                              Win
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSettle(pos, 'lose')}
                              disabled={isSettling}
                              className="cursor-pointer border-2 border-[#111111] bg-[var(--doom)] px-2 py-1 text-xs font-bold disabled:opacity-50"
                            >
                              Lose
                            </button>
                          </div>
                        ) : (
                          <span className="font-mono text-xs font-bold text-[var(--ink-muted)]">
                            Payout: {formatUsd(Number(pos.payout_usdc || 0))}
                            {pos.status === 'WON' ? ' → Wallet' : ''}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
