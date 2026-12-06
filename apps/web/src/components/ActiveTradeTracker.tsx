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
  Clock,
  Loader2,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import {
  AgentAvatar,
  BloomMascot,
  DoomBloomDuoScene,
  DoomMascot,
} from '@/components/Mascots';
import { etherscanTxUrl, formatTimeAgo, formatUsd, truncateHex } from '@/lib/format';
import { summarizeConviction } from '@/lib/positions';

interface ActiveTradeTrackerProps {
  activeThesis: ThesisRecord | null;
  positions: PositionRecord[];
  logs: AgentLogRecord[];
  adminMode: boolean;
}

const FLEET_BLUEPRINT: Array<{
  role: AgentRole;
  name: string;
  task: string;
  tint: string;
}> = [
  { role: 'scout', name: 'Bloomer', task: 'Find Live Markets', tint: 'bg-[var(--bloom-soft)]' },
  { role: 'critic', name: 'Doomer', task: 'Risk & Fit Check', tint: 'bg-[var(--solar-soft)]' },
  { role: 'trader', name: 'Zoomer', task: 'Size Your Stake', tint: 'bg-[var(--sky-soft)]' },
  { role: 'warden', name: 'Boomer', task: 'Protect Vault', tint: 'bg-[var(--lilac-soft)]' },
];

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
    const traderLog = findLatest(['uniswap_swap']);
    const wardenLog = findLatest(['bloxchain_allowed', 'bloxchain_rejected', 'settlement']);

    const isLive = activeThesis.status === 'active' || activeThesis.status === 'settled';
    const isSwapping = activeThesis.status === 'swapping';
    const isFailed = activeThesis.status === 'failed';

    const criticVerdict =
      typeof criticLog?.metadata?.verdict === 'string' ? criticLog.metadata.verdict : null;

    const scoutDone = Boolean(scoutLog) || isSwapping || isLive;
    const criticDone = Boolean(criticLog) || isSwapping || isLive;
    const traderDone = Boolean(traderLog) || isLive;
    const wardenDone = isLive;

    return [
      {
        role: 'scout' as AgentRole,
        name: 'Bloomer · Scout',
        subtitle:
          (adminMode ? scoutLog?.message : null) ??
          (scoutDone ? 'Matched live prediction markets' : 'Finding live markets…'),
        done: scoutDone,
        active:
          !isFailed &&
          !scoutDone &&
          (activeThesis.status === 'queued' || activeThesis.status === 'analyzing'),
        failed: false,
        badge: null as string | null,
        txHash: adminMode ? (scoutLog?.tx_hash ?? null) : null,
      },
      {
        role: 'critic' as AgentRole,
        name: 'Doomer · Critic',
        subtitle:
          (adminMode ? criticLog?.message : null) ??
          (isFailed && !criticDone
            ? 'Stopped during safety check'
            : criticDone
              ? 'Risk and alignment checks passed'
              : 'Waiting for market matches…'),
        done: criticDone,
        active: !isFailed && scoutDone && !criticDone,
        failed: isFailed && criticVerdict === 'REJECTED',
        badge: criticVerdict,
        txHash: adminMode ? (criticLog?.tx_hash ?? null) : null,
      },
      {
        role: 'trader' as AgentRole,
        name: 'Zoomer · Trader',
        subtitle:
          (adminMode ? traderLog?.message : null) ??
          (isFailed
            ? 'Full stake returned to Wallet'
            : traderDone
              ? 'Stake split across best markets'
              : isSwapping
                ? 'Placing your order…'
                : 'Waiting for risk check…'),
        done: traderDone,
        active: !isFailed && isSwapping,
        failed: isFailed,
        badge: null,
        txHash: adminMode ? (traderLog?.tx_hash ?? activeThesis.swap_tx_hash ?? null) : null,
      },
      {
        role: 'warden' as AgentRole,
        name: 'Boomer · Warden',
        subtitle:
          (adminMode ? wardenLog?.message : null) ??
          (isFailed
            ? 'Refunded safely to Wallet'
            : wardenDone
              ? 'Safety limits verified · Position live'
              : 'Standing by to confirm…'),
        done: wardenDone,
        active: false,
        failed: isFailed,
        badge: wardenDone ? (adminMode ? 'GUARDED' : 'PROTECTED') : null,
        txHash: adminMode ? (wardenLog?.tx_hash ?? activeThesis.position_tx_hash ?? null) : null,
      },
    ];
  }, [activeThesis, adminMode, thesisLogs]);

  if (!activeThesis || !summary) {
    return (
      <aside
        aria-label="4-agent execution pipeline"
        className="nb-card flex h-full flex-col justify-between gap-4 bg-[var(--lilac-soft)] p-5 sm:p-6"
      >
        <div className="flex flex-col items-center text-center">
          <DoomBloomDuoScene />
          <h2 className="font-display mt-2 text-lg font-extrabold tracking-tight">
            Ready when you are
          </h2>
          <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
            Every bet goes through four quick checks to find the best odds and guard your limits.
          </p>

          {/* Mini 4-Agent Blueprint Cards */}
          <div className="mt-4 grid w-full grid-cols-2 gap-2 text-left">
            {FLEET_BLUEPRINT.map((agent) => (
              <div
                key={agent.role}
                className={`flex items-center gap-2 rounded-2xl border-2 border-[#141414] px-2.5 py-2 shadow-[2px_2px_0_#141414] ${agent.tint}`}
              >
                <AgentAvatar role={agent.role} className="h-8 w-8 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold">{agent.name}</div>
                  <div className="truncate text-[10px] font-semibold text-[var(--ink-muted)]">
                    {agent.task}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--nav-dark)] px-3.5 py-2.5 text-xs font-bold text-[#FAF2E4]">
            <span>{adminMode ? 'Bloxchain Smart Account' : 'Protected Vault'}</span>
            <span className="rounded-full border border-[#141414] bg-[var(--bloom)] px-2.5 py-0.5 text-[10px] font-extrabold text-[var(--ink)]">
              {adminMode ? 'Whitelist Enforced' : 'Spend Limits Active'}
            </span>
          </div>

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
          className={`flex items-center justify-between gap-3 rounded-2xl border-2 border-[#141414] p-3.5 shadow-[2px_2px_0_#141414] ${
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
              <div className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--ink-muted)]">
                Latest Run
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
            {isOpening && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
            {statusBadge.label}
          </span>
        </div>

        {/* Connected 4-Agent Relay */}
        <ol className="relative mt-4 space-y-2.5">
          {relayStages.map((stage) => (
            <li
              key={stage.role}
              className={`relative flex items-start gap-2.5 rounded-2xl border-2 border-[#141414] px-3 py-2.5 transition-colors ${
                stage.failed
                  ? 'bg-[var(--doom-soft)]'
                  : stage.done
                    ? 'bg-[var(--bloom-soft)]/70'
                    : stage.active
                      ? 'bg-[var(--solar-soft)] shadow-[2px_2px_0_#141414]'
                      : 'bg-[var(--surface-muted)]/45 opacity-80'
              }`}
            >
              <AgentAvatar role={stage.role} className="mt-0.5 h-8 w-8 shrink-0" />

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-xs font-extrabold">{stage.name}</span>
                  <div className="flex items-center gap-1">
                    {stage.badge && (
                      <span
                        className={`rounded-full border border-[#141414] px-1.5 py-0.5 font-mono text-[9px] font-extrabold uppercase ${
                          stage.badge === 'REJECTED'
                            ? 'bg-[var(--doom)]'
                            : stage.badge === 'ADJUSTED'
                              ? 'bg-[var(--solar)]'
                              : 'bg-[var(--bloom)]'
                        }`}
                      >
                        {stage.badge}
                      </span>
                    )}
                    {stage.failed ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-[#991b1b]" aria-hidden="true" />
                    ) : stage.done ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#15803d]" aria-hidden="true" />
                    ) : stage.active ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                    )}
                  </div>
                </div>

                <p className="mt-0.5 line-clamp-2 text-[11px] font-medium leading-snug text-[var(--ink-muted)]">
                  {stage.subtitle}
                </p>

                {stage.txHash && (
                  <a
                    href={etherscanTxUrl(stage.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5 font-mono text-[10px] font-bold underline"
                  >
                    Tx {truncateHex(stage.txHash, 6, 4)}
                    <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                  </a>
                )}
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
            Brain
          </Link>
        )}
      </div>
    </aside>
  );
}
