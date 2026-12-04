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
        title: 'Reviewing conviction',
        subtitle: isFailed
          ? 'Stopped during review'
          : hasReview
            ? 'Conviction validated'
            : 'Preparing your position…',
        done: hasReview || isLive,
        failed: false,
        active:
          !isFailed &&
          (activeThesis.status === 'queued' || activeThesis.status === 'analyzing'),
      },
      {
        title: 'Allocating stake',
        subtitle: isFailed
          ? 'Stake refunded to Wallet'
          : isLive
            ? 'Allocated from Wallet balance'
            : activeThesis.status === 'swapping'
              ? 'Finalizing allocation…'
              : 'Waiting for validation…',
        done: isLive,
        failed: isFailed,
        active: activeThesis.status === 'swapping',
      },
      {
        title: isFailed ? 'Refunded to Wallet' : 'Position opened',
        subtitle: isFailed
          ? 'No funds lost — full amount returned'
          : isLive
            ? 'Ready to track in Positions'
            : 'Opening shortly…',
        done: isLive,
        failed: isFailed,
        active: false,
      },
    ];
  }, [activeThesis, thesisLogs]);

  if (!activeThesis || !summary) {
    return (
      <section aria-labelledby="tracker-heading" className="nb-card flex flex-col justify-between p-5 sm:p-6">
        <div>
          <h2 id="tracker-heading" className="text-xl font-bold tracking-tight">
            How It Works
          </h2>
          <ol className="mt-4 space-y-3 text-sm">
            <li className="border-2 border-[#111111] bg-[var(--surface-muted)] p-3 font-medium">
              <strong>1. Pick a conviction:</strong> Choose any topic, select Doom (bearish) or
              Bloom (bullish), and enter a dollar amount.
            </li>
            <li className="border-2 border-[#111111] bg-[var(--surface-muted)] p-3 font-medium">
              <strong>2. Automated execution:</strong> Your position is sized and opened
              automatically from your Wallet balance.
            </li>
            <li className="border-2 border-[#111111] bg-[var(--surface-muted)] p-3 font-medium">
              <strong>3. Track in Positions:</strong> Follow your topic, position, and live P&amp;L
              anytime on the Positions tab.
            </li>
          </ol>
        </div>

        <div className="mt-5 border-t-2 border-[#111111] pt-4">
          <Link href="/positions" className="nb-btn w-full bg-[var(--solar)] text-sm no-underline">
            <TrendingUp className="h-4 w-4" aria-hidden="true" />
            Go to Positions
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </section>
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

  return (
    <section aria-labelledby="tracker-heading" className="nb-card flex flex-col justify-between p-5 sm:p-6">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2 border-b-3 border-[#111111] pb-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
              Latest Position
            </div>
            <h2 id="tracker-heading" className="mt-0.5 text-xl font-bold tracking-tight">
              {activeThesis.topic}{' '}
              <span
                className={`nb-badge ml-1 align-middle ${
                  activeThesis.stance === 'doom' ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                }`}
              >
                {activeThesis.stance.toUpperCase()}
              </span>
            </h2>
            <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
              {formatUsd(summary.investedUsd)} · Started {formatTimeAgo(activeThesis.created_at)}
            </p>
          </div>

          <span className={`nb-badge font-mono uppercase ${statusBadge.className}`}>
            {statusBadge.label}
          </span>
        </div>

        <ol className="mt-4 space-y-2.5">
          {steps.map((step, idx) => (
            <li
              key={step.title}
              className={`flex items-start gap-3 border-2 border-[#111111] px-3 py-2.5 ${
                step.failed
                  ? 'bg-[var(--doom-soft)]'
                  : step.done
                    ? 'bg-[var(--bloom-soft)]'
                    : step.active
                      ? 'bg-[var(--solar)]'
                      : 'bg-white'
              }`}
            >
              <div className="mt-0.5 shrink-0">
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
              <div className="min-w-0">
                <div className="text-sm font-bold leading-tight">
                  {idx + 1}. {step.title}
                </div>
                <div className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">
                  {step.subtitle}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-5 flex flex-wrap gap-2.5 border-t-2 border-[#111111] pt-4">
        <Link href="/positions" className="nb-btn flex-1 bg-[var(--solar)] text-sm no-underline">
          <TrendingUp className="h-4 w-4" aria-hidden="true" />
          View in Positions
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>

        {adminMode && (
          <Link href="/agents" className="nb-btn bg-white text-sm no-underline">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Agent Logs
          </Link>
        )}
      </div>
    </section>
  );
}
