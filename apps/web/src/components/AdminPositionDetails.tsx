'use client';

import type { PositionRecord, ThesisRecord } from '@doomorbloom/shared';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  FastForward,
  Loader2,
} from 'lucide-react';
import { useState } from 'react';
import {
  etherscanTxUrl,
  formatCents,
  formatSignedUsd,
  formatUsd,
  polymarketMarketUrl,
  truncateHex,
} from '@/lib/format';

interface SettleResultBanner {
  won: boolean;
  payoutUsdc: number;
  settlementTxHash: string;
  reputationTxHash: string | null;
}

interface AdminPositionDetailsProps {
  thesis: ThesisRecord;
  legs: PositionRecord[];
  onDataUpdated: () => Promise<void>;
}

export function AdminPositionDetails({
  thesis,
  legs,
  onDataUpdated,
}: AdminPositionDetailsProps) {
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [settleBanner, setSettleBanner] = useState<SettleResultBanner | null>(null);

  const handleSettle = async (pos: PositionRecord, mode: 'auto' | 'win' | 'lose') => {
    setSettlingId(pos.id);
    setErrorMsg(null);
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
        won: Boolean(json.won),
        payoutUsdc: Number(json.payoutUsdc ?? 0),
        settlementTxHash: String(json.settlementTxHash ?? ''),
        reputationTxHash: json.reputationTxHash ? String(json.reputationTxHash) : null,
      });
      await onDataUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Settlement failed');
    } finally {
      setSettlingId(null);
    }
  };

  return (
    <details className="mt-1 border-t-2 border-dashed border-[#141414]/30 pt-3">
      <summary className="nb-admin-summary flex cursor-pointer items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)] hover:text-[var(--ink)]">
        <ChevronRight className="nb-admin-chevron h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Admin: Underlying Bets &amp; Settle ({legs.length})</span>
      </summary>

      <div className="mt-3 space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 font-mono">
          <span className="rounded-full border border-[#141414] bg-[var(--surface-muted)] px-2 py-0.5 font-bold">
            User {truncateHex(thesis.user_address, 6, 4)}
          </span>
          {thesis.deposit_tx_hash ? (
            <a
              href={etherscanTxUrl(thesis.deposit_tx_hash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--surface-muted)] px-2 py-0.5 font-bold underline"
            >
              Deposit
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : (
            <span className="rounded-full border border-[#141414] bg-[var(--surface-muted)] px-2 py-0.5 font-bold">
              Wallet USD
            </span>
          )}
          {thesis.swap_tx_hash && (
            <a
              href={etherscanTxUrl(thesis.swap_tx_hash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--sky-soft)] px-2 py-0.5 font-bold underline"
            >
              Uniswap
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
          {thesis.position_tx_hash && (
            <a
              href={etherscanTxUrl(thesis.position_tx_hash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--bloom-soft)] px-2 py-0.5 font-bold underline"
            >
              OpenPos
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>

        {settleBanner && (
          <div
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] px-3 py-2 font-bold"
          >
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {settleBanner.won
                ? `Settled WON ${formatUsd(settleBanner.payoutUsdc)} → Wallet`
                : 'Settled LOST ($0.00)'}
            </span>
            <span className="flex flex-wrap gap-1.5 font-mono">
              {settleBanner.settlementTxHash && (
                <a
                  href={etherscanTxUrl(settleBanner.settlementTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5 underline"
                >
                  Tx {truncateHex(settleBanner.settlementTxHash)}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
              {settleBanner.reputationTxHash && (
                <a
                  href={etherscanTxUrl(settleBanner.reputationTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--solar)] px-2 py-0.5 underline"
                >
                  ERC-8004
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3 py-2 font-bold text-[#7f1d1d]"
          >
            {errorMsg}
          </div>
        )}

        {legs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#141414] bg-[var(--surface-muted)] p-2.5 font-medium text-[var(--ink-muted)]">
            No underlying market legs recorded for this conviction.
          </p>
        ) : (
          <ul role="list" className="space-y-2">
            {legs.map((pos) => {
              const collateral = Number(pos.collateral_usdc || 0);
              const shares = Number(pos.shares || 0);
              const value =
                pos.status === 'OPEN'
                  ? shares * Number(pos.current_price || 0)
                  : Number(pos.payout_usdc || 0);
              const pnl = value - collateral;
              const isSettling = settlingId === pos.id;

              return (
                <li
                  key={pos.id}
                  className="space-y-2 rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/60 p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <a
                      href={polymarketMarketUrl(pos.market_slug)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex flex-1 items-start gap-1 font-bold underline decoration-2"
                    >
                      <span>{pos.question}</span>
                      <ArrowUpRight className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                    </a>
                    <span
                      className={`nb-badge font-mono ${
                        pos.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                      }`}
                    >
                      {pos.side}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <span>
                      {formatCents(Number(pos.entry_price))} → {formatCents(Number(pos.current_price))} ·{' '}
                      {formatUsd(collateral)} ({shares.toFixed(2)} sh)
                    </span>
                    <span
                      className={`rounded-full border border-[#141414] px-2 py-0.5 font-bold ${
                        pnl >= 0 ? 'bg-[var(--bloom-soft)]' : 'bg-[var(--doom-soft)]'
                      }`}
                    >
                      {formatSignedUsd(pnl)} · {pos.status}
                    </span>
                  </div>

                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface)]">
                    <div
                      className={`h-full ${
                        pos.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                      }`}
                      style={{
                        width: `${Math.max(3, Math.min(100, Number(pos.current_price || 0) * 100))}%`,
                      }}
                    />
                  </div>

                  {pos.rationale && (
                    <p className="text-[11px] font-medium leading-snug text-[var(--ink-muted)]">
                      {pos.rationale}
                    </p>
                  )}

                  {pos.status === 'OPEN' ? (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleSettle(pos, 'auto')}
                        disabled={isSettling}
                        className="cursor-pointer rounded-full border-2 border-[#141414] bg-[var(--solar)] px-2.5 py-1 text-xs font-bold shadow-[2px_2px_0_#141414] disabled:opacity-50"
                      >
                        {isSettling ? (
                          <Loader2 className="mr-1 inline h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <FastForward className="mr-1 inline h-3 w-3" aria-hidden="true" />
                        )}
                        Settle
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSettle(pos, 'win')}
                        disabled={isSettling}
                        className="cursor-pointer rounded-full border-2 border-[#141414] bg-[var(--bloom)] px-2.5 py-1 text-xs font-bold disabled:opacity-50"
                      >
                        Win
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSettle(pos, 'lose')}
                        disabled={isSettling}
                        className="cursor-pointer rounded-full border-2 border-[#141414] bg-[var(--doom)] px-2.5 py-1 text-xs font-bold disabled:opacity-50"
                      >
                        Lose
                      </button>
                      {pos.onchain_position_id !== null && (
                        <span className="ml-auto font-mono text-[11px] text-[var(--ink-muted)]">
                          ID #{pos.onchain_position_id}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--ink-muted)]">
                      <span>Payout: {formatUsd(Number(pos.payout_usdc || 0))}</span>
                      {pos.settlement_tx_hash && (
                        <a
                          href={etherscanTxUrl(pos.settlement_tx_hash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 font-bold text-[var(--ink)] underline"
                        >
                          {truncateHex(pos.settlement_tx_hash)}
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
      </div>
    </details>
  );
}
