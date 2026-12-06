'use client';

import {
  AGENT_DISPLAY_NAMES,
  type AgentEventType,
  type AgentLogRecord,
  type AgentRole,
  type ThesisRecord,
} from '@doomorbloom/shared';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Coins,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { AgentAvatar } from '@/components/Mascots';
import { etherscanTxUrl, formatTimeAgo, truncateHex } from '@/lib/format';

interface LiveAgentFeedProps {
  activeThesis: ThesisRecord | null;
  logs: AgentLogRecord[];
  realtimeStatus: string;
}

const ROLE_STYLES: Record<AgentRole, { bg: string; label: string }> = {
  scout: { bg: 'bg-[var(--bloom)]', label: 'Bloomer · scout' },
  critic: { bg: 'bg-[var(--solar)]', label: 'Doomer · critic' },
  trader: { bg: 'bg-[var(--sky)]', label: 'Zoomer · trader' },
  warden: { bg: 'bg-[var(--lilac)]', label: 'Boomer · warden' },
};

const EVENT_LABELS: Record<AgentEventType, string> = {
  gamma_scan: 'GAMMA SCAN',
  llm_mapping: 'THESIS MAP',
  critic_audit: 'ADVERSARIAL AUDIT',
  uniswap_swap: 'UNISWAP SWAP',
  bloxchain_allowed: 'BLOXCHAIN ALLOWED',
  bloxchain_rejected: 'BLOXCHAIN REJECTED',
  settlement: 'SETTLEMENT',
  x402_paid: 'x402 PAID',
  wallet_deposit: 'WALLET DEPOSIT',
  wallet_withdrawal: 'WALLET WITHDRAW',
};

function EventIcon({ type }: { type: AgentEventType }) {
  switch (type) {
    case 'critic_audit':
      return <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'bloxchain_rejected':
      return <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'bloxchain_allowed':
    case 'settlement':
      return <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'uniswap_swap':
    case 'x402_paid':
    case 'wallet_deposit':
    case 'wallet_withdrawal':
      return <Coins className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'llm_mapping':
      return <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />;
    default:
      return <Bot className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

export function LiveAgentFeed({
  activeThesis,
  logs,
  realtimeStatus,
}: LiveAgentFeedProps) {
  const [scope, setScope] = useState<'thesis' | 'all'>('thesis');

  const filteredLogs = useMemo(() => {
    if (scope === 'all' || !activeThesis) return logs;
    return logs.filter((log) => log.thesis_id === activeThesis.id);
  }, [activeThesis, logs, scope]);

  const stageFlags = useMemo(() => {
    const scoped = activeThesis
      ? logs.filter((l) => l.thesis_id === activeThesis.id)
      : [];
    const has = (t: AgentEventType) => scoped.some((l) => l.event_type === t);
    return {
      scoutDone: has('gamma_scan') || has('llm_mapping'),
      criticDone: has('critic_audit'),
      traderDone:
        has('uniswap_swap') ||
        activeThesis?.status === 'active' ||
        activeThesis?.status === 'settled',
      wardenDone:
        has('bloxchain_allowed') ||
        activeThesis?.status === 'active' ||
        activeThesis?.status === 'settled',
    };
  }, [activeThesis, logs]);

  return (
    <section aria-labelledby="feed-heading" className="nb-card flex flex-col p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b-2 border-[#141414]/15 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="nb-badge bg-[var(--lilac)]">LIVE TELEMETRY</span>
            <span
              className={`nb-badge ${
                realtimeStatus === 'SUBSCRIBED' ? 'bg-[var(--bloom)]' : 'bg-[var(--surface-muted)]'
              }`}
            >
              <Radio className="h-3 w-3" aria-hidden="true" />
              {realtimeStatus === 'SUBSCRIBED' ? 'Realtime Live' : 'Sync Active'}
            </span>
          </div>
          <h2 id="feed-heading" className="mt-2 text-2xl font-extrabold tracking-tight">
            Multi-Agent Execution Feed
          </h2>
          <p className="mt-1 text-sm font-medium text-[var(--ink-muted)]">
            Live stream across Bloomer, Doomer&apos;s adversarial audit, Zoomer&apos;s Uniswap
            route, and Boomer&apos;s Bloxchain auto-execute.
          </p>
        </div>

        <div className="flex items-center gap-2" role="group" aria-label="Log filter scope">
          <button
            type="button"
            onClick={() => setScope('thesis')}
            aria-pressed={scope === 'thesis'}
            className={`nb-pill-chip ${
              scope === 'thesis'
                ? 'bg-[var(--solar)]'
                : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
            }`}
          >
            Selected Thesis
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            aria-pressed={scope === 'all'}
            className={`nb-pill-chip ${
              scope === 'all'
                ? 'bg-[var(--solar)]'
                : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
            }`}
          >
            All Fleet Events
          </button>
        </div>
      </div>

      {/* 4-Agent Pipeline Progress Strip */}
      {activeThesis && (
        <div className="nb-card-inset mb-4 p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span className="flex items-center gap-1.5">
              <span>Active Run:</span>
              <span className="rounded-full border border-[#141414] bg-[var(--surface)] px-2.5 py-0.5 font-extrabold">
                {activeThesis.topic}
              </span>
              <span
                className={`rounded-full border border-[#141414] px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                  activeThesis.stance === 'doom' ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                }`}
              >
                {activeThesis.stance}
              </span>
            </span>
            <span className="nb-badge bg-[var(--surface)] font-mono uppercase">
              STATUS: {activeThesis.status}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            {(
              [
                { role: 'scout', name: '1. Bloomer', sub: 'Gamma + Map', done: stageFlags.scoutDone, color: 'bg-[var(--bloom-soft)]' },
                { role: 'critic', name: '2. Doomer', sub: 'Critic Audit', done: stageFlags.criticDone, color: 'bg-[var(--solar-soft)]' },
                { role: 'trader', name: '3. Zoomer', sub: 'Uniswap + Sign', done: stageFlags.traderDone, color: 'bg-[var(--sky-soft)]' },
                { role: 'warden', name: '4. Boomer', sub: 'Auto-Execute', done: stageFlags.wardenDone, color: 'bg-[var(--lilac-soft)]' },
              ] as const
            ).map((step, idx) => (
              <div key={step.role} className="flex items-center gap-1.5">
                <div
                  className={`flex flex-1 items-center gap-2 rounded-2xl border-2 border-[#141414] px-2.5 py-2 text-xs ${
                    step.done
                      ? `${step.color} shadow-[2px_2px_0_#141414]`
                      : 'bg-[var(--surface)] opacity-70'
                  }`}
                >
                  <AgentAvatar role={step.role} className="h-8 w-8 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1 font-extrabold">
                      <span className="truncate">{step.name}</span>
                      {step.done ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803d]" aria-hidden="true" />
                      ) : (
                        <Activity className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="truncate text-[11px] font-semibold text-[var(--ink-muted)]">
                      {step.sub}
                    </div>
                  </div>
                </div>
                {idx < 3 && (
                  <ArrowRight
                    className="hidden h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)] sm:block"
                    aria-hidden="true"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Feed Items */}
      <div className="max-h-[500px] space-y-3 overflow-y-auto pr-1">
        {filteredLogs.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-[#141414] bg-[var(--surface-muted)]/60 p-6 text-center text-sm font-semibold text-[var(--ink-muted)]">
            No logs yet for this view. Deposit a thesis or switch to &ldquo;All Fleet Events&rdquo;.
          </div>
        ) : (
          filteredLogs.map((log) => {
            const roleMeta = ROLE_STYLES[log.agent_role] ?? {
              bg: 'bg-[var(--surface)]',
              label: AGENT_DISPLAY_NAMES[log.agent_role] ?? log.agent_role,
            };
            const isRejected = log.event_type === 'bloxchain_rejected';
            const verdict =
              typeof log.metadata?.verdict === 'string' ? log.metadata.verdict : null;
            const rejectedIds = Array.isArray(log.metadata?.rejectedConditionIds)
              ? (log.metadata.rejectedConditionIds as string[])
              : [];

            return (
              <article
                key={log.id}
                className={`nb-card-sm flex items-start gap-3 p-3.5 ${
                  isRejected ? 'bg-[var(--doom-soft)]' : 'bg-[var(--surface)]'
                }`}
              >
                <AgentAvatar
                  role={log.agent_role}
                  className="mt-0.5 hidden h-9 w-9 shrink-0 sm:block"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`nb-badge ${roleMeta.bg}`}>{roleMeta.label}</span>
                      <span className="nb-badge bg-[var(--surface-muted)] font-mono">
                        <EventIcon type={log.event_type} />
                        {EVENT_LABELS[log.event_type] ?? log.event_type}
                      </span>
                      {verdict && (
                        <span
                          className={`nb-badge font-mono ${
                            verdict === 'APPROVED'
                              ? 'bg-[var(--bloom)]'
                              : verdict === 'ADJUSTED'
                                ? 'bg-[var(--solar)]'
                                : 'bg-[var(--doom)]'
                          }`}
                        >
                          VERDICT: {verdict}
                        </span>
                      )}
                    </div>
                    <time
                      dateTime={log.created_at}
                      className="font-mono text-xs font-medium text-[var(--ink-muted)]"
                    >
                      {formatTimeAgo(log.created_at)}
                    </time>
                  </div>

                  <p className="mt-2 text-sm font-medium leading-snug">{log.message}</p>

                  {rejectedIds.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#7f1d1d]">
                      <span className="font-bold">Vetoed:</span>
                      {rejectedIds.map((id) => (
                        <span
                          key={id}
                          className="rounded-full border border-[#991b1b]/40 bg-[var(--surface)] px-2 py-0.5"
                        >
                          {truncateHex(id, 8, 6)}
                        </span>
                      ))}
                    </div>
                  )}

                  {log.tx_hash && (
                    <div className="mt-2.5">
                      <a
                        href={etherscanTxUrl(log.tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border-2 border-[#141414] bg-[var(--surface-muted)] px-2.5 py-0.5 font-mono text-xs font-bold underline decoration-2 hover:bg-[var(--solar)]"
                      >
                        Sepolia Tx: {truncateHex(log.tx_hash, 10, 6)}
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    </div>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
