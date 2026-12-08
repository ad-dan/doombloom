'use client';

import type {
  AgentLogRecord,
  AgentRole,
  PositionRecord,
  ThesisRecord,
} from '@doomorbloom/shared';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  Loader2,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { AgentAvatar } from '@/components/Mascots';
import { formatTimeAgo, formatUsd, solanaExplorerTxUrl, truncateAddress } from '@/lib/format';
import { summarizeConviction } from '@/lib/positions';

interface ActiveTradeTrackerProps {
  activeThesis: ThesisRecord | null;
  positions: PositionRecord[];
  logs: AgentLogRecord[];
  adminMode: boolean;
}

export function ActiveTradeTracker({
  activeThesis,
  positions,
  logs,
  adminMode,
}: ActiveTradeTrackerProps) {
  const thesisLogs = useMemo(() => {
    if (!activeThesis) return [];
    return logs.filter((l) => l.thesis_id === activeThesis.id);
  }, [activeThesis, logs]);

  const summary = useMemo(
    () => (activeThesis ? summarizeConviction(activeThesis, positions) : null),
    [activeThesis, positions],
  );

  const relayStages = useMemo(() => {
    if (!activeThesis) return [];

    const findLatest = (types: AgentLogRecord['event_type'][]) =>
      thesisLogs.find((l) => types.includes(l.event_type)) ?? null;

    const scoutLog = findLatest(['llm_mapping', 'gamma_scan']);
    const criticLog = findLatest(['critic_audit']);
    const traderLog = findLatest(['pm_amm_swap']);
    const wardenLog = findLatest(['pm_amm_seed', 'settlement', 'pm_amm_claim']);

    const isOpenDraft = activeThesis.status === 'open';
    const isLive = activeThesis.status === 'active' || activeThesis.status === 'settled';
    const isSwapping = activeThesis.status === 'swapping';
    const isFailed = activeThesis.status === 'failed';

    const criticVerdict =
      typeof criticLog?.metadata?.verdict === 'string' ? criticLog.metadata.verdict : null;

    const scoutDone = Boolean(scoutLog) || isOpenDraft || isSwapping || isLive;
    const criticDone = Boolean(criticLog) || isOpenDraft || isSwapping || isLive;
    const traderDone = Boolean(traderLog) || isLive;
    const wardenDone = isLive;

    return [
      {
        role: 'scout' as AgentRole,
        name: 'Bloomer',
        label: scoutDone ? 'Markets matched' : 'Matching markets…',
        done: scoutDone,
        active:
          !isFailed &&
          !scoutDone &&
          (activeThesis.status === 'queued' || activeThesis.status === 'analyzing'),
        failed: false,
        txHash: adminMode ? (scoutLog?.tx_hash ?? null) : null,
      },
      {
        role: 'critic' as AgentRole,
        name: 'Doomer',
        label: criticDone ? 'Reviewed' : 'Reviewing…',
        done: criticDone,
        active: !isFailed && scoutDone && !criticDone,
        failed: isFailed && criticVerdict === 'REJECTED',
        txHash: adminMode ? (criticLog?.tx_hash ?? null) : null,
      },
      {
        role: 'trader' as AgentRole,
        name: 'Zoomer',
        label: traderDone ? 'Executed' : isSwapping ? 'Executing…' : 'Ready to trade',
        done: traderDone,
        active: !isFailed && isSwapping,
        failed: isFailed,
        txHash: adminMode ? (traderLog?.tx_hash ?? activeThesis.trade_tx_sig ?? null) : null,
      },
      {
        role: 'warden' as AgentRole,
        name: 'Boomer',
        label: wardenDone ? 'Settling active' : 'Standing by',
        done: wardenDone,
        active: false,
        failed: isFailed,
        txHash: adminMode ? (wardenLog?.tx_hash ?? null) : null,
      },
    ];
  }, [activeThesis, adminMode, thesisLogs]);

  if (!activeThesis || !summary) {
    return null;
  }

  const statusBadge = (() => {
    if (activeThesis.status === 'open') {
      return { label: 'Draft', className: 'bg-[var(--sky)] text-[var(--ink)]' };
    }
    switch (summary.lifecycle) {
      case 'closed':
        return { label: 'Closed', className: 'bg-[var(--term-surface)] text-[var(--term-ink-muted)] border border-[var(--term-border-strong)]' };
      case 'settled':
        return { label: 'Settled', className: 'bg-[var(--bloom)] text-[var(--ink)]' };
      case 'failed':
        return { label: 'Failed', className: 'bg-[var(--doom)] text-[var(--ink)]' };
      case 'live':
      case 'partial':
        return { label: 'Live', className: 'bg-[var(--bloom)] text-[var(--ink)]' };
      default:
        return { label: 'Processing', className: 'bg-[var(--solar)] text-[var(--ink)]' };
    }
  })();

  const isOpening = summary.lifecycle === 'opening' && activeThesis.status !== 'open';

  return (
    <details
      open={isOpening}
      className="nb-details nb-terminal px-4 py-3"
    >
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs font-bold text-[var(--term-ink)]">
        <span className="flex min-w-0 items-center gap-2">
          <ChevronRight className="nb-details-chevron h-3.5 w-3.5 shrink-0 text-[var(--term-ink-muted)]" aria-hidden="true" />
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${statusBadge.className}`}
          >
            {isOpening && <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />}
            {statusBadge.label}
          </span>
          <span className="truncate font-extrabold text-[var(--term-ink)]">{activeThesis.topic}</span>
          <span className="hidden font-mono text-[11px] font-medium text-[var(--term-ink-muted)] tabular-nums sm:inline">
            {summary.investedUsd > 0 ? `${formatUsd(summary.investedUsd)} · ` : ''}
            {formatTimeAgo(activeThesis.created_at)}
          </span>
        </span>
        <span className="shrink-0 font-mono text-[11px] font-semibold text-[var(--term-ink-muted)]">
          Pipeline
        </span>
      </summary>

      <div className="mt-3 space-y-2.5 border-t border-[var(--term-border)] pt-3">
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {relayStages.map((stage) => (
            <li
              key={stage.role}
              className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-xs ${
                stage.failed
                  ? 'border-[#f87171]/60 bg-[#2a1717] text-[var(--term-ink)]'
                  : stage.done
                    ? 'border-[var(--bloom)]/40 bg-[var(--term-surface)] text-[var(--term-ink)]'
                    : stage.active
                      ? 'border-[var(--solar)]/60 bg-[var(--term-surface)] text-[var(--term-ink)]'
                      : 'border-[var(--term-border)] bg-[var(--term-surface)]/50 text-[var(--term-ink-muted)] opacity-75'
              }`}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] p-0.5">
                <AgentAvatar role={stage.role} className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1 font-extrabold">
                  <span className="truncate text-[11px]">{stage.name}</span>
                  {stage.failed ? (
                    <AlertTriangle className="h-3 w-3 shrink-0 text-[#fca5a5]" aria-hidden="true" />
                  ) : stage.done ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--bloom)]" aria-hidden="true" />
                  ) : stage.active ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--solar)]" aria-hidden="true" />
                  ) : (
                    <Clock className="h-3 w-3 shrink-0 text-[var(--term-ink-muted)]" aria-hidden="true" />
                  )}
                </div>
                <div className="truncate text-[10px] font-semibold text-[var(--term-ink-muted)]">
                  {stage.label}
                </div>
                {stage.txHash && (
                  <a
                    href={solanaExplorerTxUrl(stage.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-0.5 inline-flex items-center gap-0.5 font-mono text-[10px] font-bold text-[var(--sky)] hover:underline"
                  >
                    {truncateAddress(stage.txHash, 4, 4)}
                    <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap items-center justify-end gap-3 text-xs font-bold">
          {adminMode && (
            <Link
              href="/agents"
              className="inline-flex items-center gap-1 text-[var(--term-ink-muted)] underline transition-colors hover:text-[var(--term-ink)]"
            >
              View logs
            </Link>
          )}
          <Link
            href="/positions"
            className="inline-flex items-center gap-1 text-[var(--solar)] transition-colors hover:underline"
          >
            Portfolio
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </details>
  );
}
