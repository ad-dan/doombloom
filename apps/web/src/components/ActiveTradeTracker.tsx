'use client';

import type {
  AgentLogRecord,
  PositionRecord,
  ThesisRecord,
} from '@doomorbloom/shared';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { formatCents, formatTimeAgo, formatUsd } from '@/lib/format';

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
  const thesisPositions = useMemo(() => {
    if (!activeThesis) return [];
    return positions.filter((p) => p.thesis_id === activeThesis.id);
  }, [activeThesis, positions]);

  const thesisLogs = useMemo(() => {
    if (!activeThesis) return [];
    return logs.filter((l) => l.thesis_id === activeThesis.id);
  }, [activeThesis, logs]);

  const steps = useMemo(() => {
    const hasScan = thesisLogs.some(
      (l) => l.event_type === 'gamma_scan' || l.event_type === 'llm_mapping',
    );
    const hasRisk = thesisLogs.some((l) => l.event_type === 'critic_audit');
    const isLive =
      activeThesis?.status === 'active' || activeThesis?.status === 'settled';
    const isFailed = activeThesis?.status === 'failed';
    const isWalletFunded = activeThesis?.funding_source !== 'legacy_deposit';
    const hasSwap =
      isWalletFunded
        ? activeThesis?.status === 'swapping' || isLive
        : thesisLogs.some((l) => l.event_type === 'uniswap_swap') || isLive;

    return [
      {
        title: 'Find matching markets',
        subtitle: hasScan ? 'Live markets selected' : 'Searching prediction markets…',
        done: hasScan || isLive,
        active: activeThesis?.status === 'queued' || activeThesis?.status === 'analyzing',
      },
      {
        title: 'Verify risk & odds',
        subtitle: hasRisk ? 'Framing & liquidity verified' : 'Checking market quality…',
        done: hasRisk || isLive,
        active: activeThesis?.status === 'analyzing' && hasScan && !hasRisk,
      },
      {
        title: isWalletFunded ? 'Reserve wallet stake' : 'Prepare funds',
        subtitle: isWalletFunded
          ? isLive
            ? 'Allocated from Wallet USD'
            : 'Checking limits & reserving USD…'
          : hasSwap
            ? 'Converted to USDC'
            : 'Routing liquidity…',
        done: isLive,
        active: activeThesis?.status === 'swapping',
      },
      {
        title: 'Open basket positions',
        subtitle: isFailed
          ? 'Stopped during execution'
          : isLive
            ? `${thesisPositions.length} market position${thesisPositions.length === 1 ? '' : 's'} live`
            : 'Waiting for execution…',
        done: isLive,
        active: false,
      },
    ];
  }, [activeThesis, thesisLogs, thesisPositions.length]);

  const totalAllocated = useMemo(
    () => thesisPositions.reduce((sum, p) => sum + Number(p.collateral_usdc || 0), 0),
    [thesisPositions],
  );

  if (!activeThesis) {
    return (
      <section aria-labelledby="tracker-heading" className="nb-card flex flex-col justify-between p-5 sm:p-6">
        <div>
          <h2 id="tracker-heading" className="text-xl font-bold tracking-tight">
            How It Works
          </h2>
          <ol className="mt-4 space-y-3 text-sm">
            <li className="border-2 border-[#111111] bg-[var(--surface-muted)] p-3 font-medium">
              <strong>1. Pick a conviction:</strong> Choose any topic and whether you expect upside
              (Bloom) or downside (Doom).
            </li>
            <li className="border-2 border-[#111111] bg-[var(--surface-muted)] p-3 font-medium">
              <strong>2. Automated market selection:</strong> Our system scans live prediction
              markets and filters out weak liquidity.
            </li>
            <li className="border-2 border-[#111111] bg-[var(--surface-muted)] p-3 font-medium">
              <strong>3. Track P&amp;L anytime:</strong> Follow mark-to-market pricing inside your
              Portfolio.
            </li>
          </ol>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="tracker-heading" className="nb-card flex flex-col justify-between p-5 sm:p-6">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2 border-b-3 border-[#111111] pb-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
              Latest Conviction Run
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
              Started {formatTimeAgo(activeThesis.created_at)}
            </p>
          </div>

          <span
            className={`nb-badge font-mono uppercase ${
              activeThesis.status === 'active' || activeThesis.status === 'settled'
                ? 'bg-[var(--bloom)]'
                : activeThesis.status === 'failed'
                  ? 'bg-[var(--doom)]'
                  : 'bg-[var(--solar)]'
            }`}
          >
            {activeThesis.status === 'active' ? 'LIVE' : activeThesis.status}
          </span>
        </div>

        {/* 4-Step Progress */}
        <ol className="mt-4 space-y-2.5">
          {steps.map((step, idx) => (
            <li
              key={step.title}
              className={`flex items-start gap-3 border-2 border-[#111111] px-3 py-2.5 ${
                step.done
                  ? 'bg-[var(--bloom-soft)]'
                  : step.active
                    ? 'bg-[var(--solar)]'
                    : 'bg-white'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {step.done ? (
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

        {/* Basket Preview */}
        {thesisPositions.length > 0 && (
          <div className="mt-4 border-2 border-[#111111] bg-[var(--surface-muted)] p-3.5">
            <div className="flex items-center justify-between text-xs font-bold uppercase">
              <span className="flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Basket Allocation ({thesisPositions.length})
              </span>
              <span className="font-mono">{formatUsd(totalAllocated)}</span>
            </div>
            <ul className="mt-2.5 space-y-2">
              {thesisPositions.slice(0, 3).map((pos) => (
                <li
                  key={pos.id}
                  className="flex items-center justify-between gap-2 border-2 border-[#111111] bg-white px-2.5 py-2 text-xs"
                >
                  <span className="line-clamp-1 font-semibold">{pos.question}</span>
                  <span className="shrink-0 font-mono font-bold">
                    {pos.side} @ {formatCents(Number(pos.current_price))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Footer CTAs */}
      <div className="mt-5 flex flex-wrap gap-2.5 border-t-2 border-[#111111] pt-4">
        <Link href="/portfolio" className="nb-btn flex-1 bg-[var(--solar)] text-sm no-underline">
          <TrendingUp className="h-4 w-4" aria-hidden="true" />
          View Full Portfolio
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
