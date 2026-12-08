'use client';

import type { PositionRecord, ThesisRecord } from '@doomorbloom/shared';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import {
  formatCents,
  formatSignedUsd,
  formatUsd,
  polymarketMarketUrl,
  solanaExplorerAddressUrl,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';

interface AdminPositionDetailsProps {
  thesis: ThesisRecord;
  legs: PositionRecord[];
}

export function AdminPositionDetails({
  thesis,
  legs,
}: AdminPositionDetailsProps) {
  return (
    <details className="mt-1 border-t border-dashed border-[var(--border-medium)] pt-3">
      <summary className="nb-admin-summary flex cursor-pointer items-center gap-1.5 text-xs font-bold text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]">
        <ChevronRight className="nb-admin-chevron h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Admin: Underlying legs ({legs.length})</span>
      </summary>

      <div className="nb-terminal mt-3 space-y-3 p-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 font-mono">
          <span className="nb-terminal-pill bg-[var(--term-surface)] text-[var(--term-ink)]">
            User {truncateAddress(thesis.user_address, 5, 4)}
          </span>
          {thesis.trade_tx_sig && (
            <a
              href={solanaExplorerTxUrl(thesis.trade_tx_sig)}
              target="_blank"
              rel="noreferrer"
              className="nb-terminal-pill bg-[var(--term-surface)] text-[var(--sky)] transition-colors hover:border-[var(--sky)] hover:text-[var(--term-ink)]"
            >
              Swap Tx
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>

        {legs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--term-border-strong)] bg-[var(--term-surface)] p-2.5 font-medium text-[var(--term-ink-muted)]">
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

              return (
                <li
                  key={pos.id}
                  className="nb-terminal-row space-y-2 p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <a
                      href={
                        pos.market_pda
                          ? solanaExplorerAddressUrl(pos.market_pda)
                          : polymarketMarketUrl(pos.market_slug)
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex flex-1 items-start gap-1 font-bold text-[var(--term-ink)] underline decoration-[var(--term-border-strong)] transition-colors hover:text-[var(--solar)]"
                    >
                      <span>{pos.question}</span>
                      <ArrowUpRight className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                    </a>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)] ${
                        pos.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                      }`}
                    >
                      {pos.side}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                    <span className="text-[var(--term-ink-muted)]">
                      {formatCents(Number(pos.entry_price))} →{' '}
                      <strong className="text-[var(--term-ink)]">
                        {formatCents(Number(pos.current_price))}
                      </strong>{' '}
                      · {formatUsd(collateral)} ({shares.toFixed(2)} sh)
                    </span>
                    <span
                      className={`nb-terminal-pill bg-[var(--term-bg)] ${
                        pnl >= 0
                          ? 'border-[var(--bloom)]/40 text-[var(--bloom)]'
                          : 'border-[#f87171]/40 text-[#fca5a5]'
                      }`}
                    >
                      {formatSignedUsd(pnl)} · {pos.status}
                    </span>
                  </div>

                  {pos.settlement_tx_hash && (
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--term-ink-muted)]">
                      <span>Payout: {formatUsd(Number(pos.payout_usdc || 0))}</span>
                      <a
                        href={solanaExplorerTxUrl(pos.settlement_tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 font-bold text-[var(--sky)] hover:underline"
                      >
                        {truncateAddress(pos.settlement_tx_hash)}
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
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
