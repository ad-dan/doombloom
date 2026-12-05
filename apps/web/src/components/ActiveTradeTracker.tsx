'use client';

import type {
  AgentLogRecord,
  PositionRecord,
  ThesisRecord,
} from '@doomorbloom/shared';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { BloomMascot, DoomBloomDuoScene, DoomMascot } from '@/components/Mascots';
import { formatTimeAgo, formatUsd } from '@/lib/format';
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

  const steps = useMemo(() => {
    if (!activeThesis) return [];
    const hasReview =
      thesisLogs.some(
        (l) =>
          l.event_type === 'gamma_scan' ||
          l.event_type === 'llm_mapping' ||
          l.event_type === 'critic_audit',
      ) ||
      activeThesis.status === 'swapping' ||
      activeThesis.status === 'active' ||
      activeThesis.status === 'settled';
    const isLive =
      activeThesis.status === 'active' || activeThesis.status === 'settled';
    const isFailed = activeThesis.status === 'failed';

    return [
      {
        title: 'Conviction review',
        subtitle: isFailed
          ? 'Stopped during review'
          : hasReview
            ? 'Markets matched'
            : 'Scanning markets…',
        done: hasReview || isLive,
        failed: false,
        active:
          !isFailed &&
          (activeThesis.status === 'queued' || activeThesis.status === 'analyzing'),
      },
      {
        title: 'Stake allocation',
        subtitle: isFailed
          ? 'Returned to Wallet'
          : isLive
            ? 'Funded from Wallet'
            : activeThesis.status === 'swapping'
              ? 'Finalizing order…'
              : 'Waiting for review…',
        done: isLive,
        failed: isFailed,
        active: activeThesis.status === 'swapping',
      },
      {
        title: isFailed ? 'Refunded' : 'Position live',
        subtitle: isFailed
          ? 'Full stake returned'
          : isLive
            ? 'Tracking in Positions'
            : 'Opening shortly…',
        done: isLive,
        failed: isFailed,
        active: false,
      },
    ];
  }, [activeThesis, thesisLogs]);

  if (!activeThesis || !summary) {
    return (
      <aside
        aria-label="Trading overview"
        className="nb-card flex h-full flex-col justify-between bg-[var(--lilac-soft)] p-5 sm:p-6"
      >
        <div className="flex flex-col items-center text-center">
          <DoomBloomDuoScene />
          <h2 className="font-display mt-2 text-lg font-extrabold tracking-tight">
            Ready when you are
          </h2>
          <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
            Topic → Doom or Bloom → Amount → Invest
          </p>

          <div className="mt-4 flex flex-wrap justify-center gap-1.5">
            {['1. Pick topic', '2. Back side', '3. Track P&L'].map((step) => (
              <span
                key={step}
                className="rounded-full border-2 border-[#141414] bg-[var(--surface)] px-3 py-1 text-xs font-bold shadow-[2px_2px_0_#141414]"
              >
                {step}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-5">
          <Link href="/positions" className="nb-btn w-full bg-[var(--solar)] text-sm no-underline">
            <TrendingUp className="h-4 w-4" aria-hidden="true" />
            View Positions
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </aside>
    );
  }

  const statusBadge = (() => {
    switch (summary.lifecycle) {
      case 'closed':
        return { label: 'CLOSED', className: 'bg-[var(--surface-muted)]' };
      case 'settled':
        return { label: 'SETTLED', className: 'bg-[var(--bloom)]' };
      case 'failed':
        return { label: 'REFUNDED', className: 'bg-[var(--doom)]' };
      case 'live':
      case 'partial':
        return { label: 'LIVE', className: 'bg-[var(--bloom)]' };
      default:
        return { label: 'OPENING', className: 'bg-[var(--solar)]' };
    }
  })();

  const isDoom = activeThesis.stance === 'doom';
  const isOpening = summary.lifecycle === 'opening';
  const isFailed = summary.lifecycle === 'failed';

  return (
    <aside
      aria-labelledby="tracker-heading"
      className="nb-card flex h-full flex-col justify-between bg-[var(--surface)] p-5 sm:p-6"
    >
      <div>
        <div
          className={`flex items-center justify-between gap-3 rounded-2xl border-2 border-[#141414] p-3.5 ${
            isDoom ? 'bg-[var(--doom-soft)]' : 'bg-[var(--bloom-soft)]'
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className={isOpening ? 'mascot-float shrink-0' : 'shrink-0'}>
              {isDoom ? (
                <DoomMascot
                  variant="badge"
                  mood={isFailed ? 'oops' : 'default'}
                  className="h-11 w-11"
                />
              ) : (
                <BloomMascot
                  variant="badge"
                  mood={isFailed ? 'oops' : 'excited'}
                  className="h-11 w-11"
                />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--ink-muted)]">
                Latest Position
              </div>
              <h2 id="tracker-heading" className="truncate text-lg font-extrabold tracking-tight">
                {activeThesis.topic}
              </h2>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-bold">
                <span
                  className={`rounded-full border-[1.5px] border-[#141414] px-2 py-0.5 text-[10px] font-extrabold ${
                    isDoom ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                  }`}
                >
                  {activeThesis.stance.toUpperCase()}
                </span>
                <span className="tabular-nums text-[var(--ink-muted)]">
                  {formatUsd(summary.investedUsd)} · {formatTimeAgo(activeThesis.created_at)}
                </span>
              </div>
            </div>
          </div>

          <span className={`nb-badge shrink-0 uppercase ${statusBadge.className}`}>
            {statusBadge.label}
          </span>
        </div>

        <ol className="mt-4 space-y-2">
          {steps.map((step, idx) => (
            <li
              key={step.title}
              className={`flex items-center gap-3 rounded-2xl border-2 border-[#141414] px-3.5 py-2.5 ${
                step.failed
                  ? 'bg-[var(--doom-soft)]'
                  : step.done
                    ? 'bg-[var(--bloom-soft)]'
                    : step.active
                      ? 'bg-[var(--solar)]'
                      : 'bg-[var(--surface-muted)]/60'
              }`}
            >
              <div className="shrink-0">
                {step.failed ? (
                  <AlertTriangle className="h-4 w-4 text-[#991b1b]" aria-hidden="true" />
                ) : step.done ? (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                ) : step.active ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Clock className="h-4 w-4 text-[var(--ink-muted)]" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold leading-tight">
                  {idx + 1}. {step.title}
                </div>
                <div className="text-xs font-medium text-[var(--ink-muted)]">{step.subtitle}</div>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Link href="/positions" className="nb-btn flex-1 bg-[var(--solar)] text-sm no-underline">
          <TrendingUp className="h-4 w-4" aria-hidden="true" />
          Open Positions
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>

        {adminMode && (
          <Link href="/agents" className="nb-btn bg-[var(--lilac-soft)] text-sm no-underline">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Logs
          </Link>
        )}
      </div>
    </aside>
  );
}
