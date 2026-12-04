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
      return <ShieldCheck className="h-4 w-4" aria-hidden="true" />;
    case 'bloxchain_rejected':
      return <ShieldAlert className="h-4 w-4" aria-hidden="true" />;
    case 'bloxchain_allowed':
    case 'settlement':
      return <CheckCircle2 className="h-4 w-4" aria-hidden="true" />;
    case 'uniswap_swap':
    case 'x402_paid':
    case 'wallet_deposit':
    case 'wallet_withdrawal':
      return <Coins className="h-4 w-4" aria-hidden="true" />;
    case 'llm_mapping':
      return <Sparkles className="h-4 w-4" aria-hidden="true" />;
    default:
      return <Bot className="h-4 w-4" aria-hidden="true" />;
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
      traderDone: has('uniswap_swap') || activeThesis?.status === 'active' || activeThesis?.status === 'settled',
      wardenDone: has('bloxchain_allowed') || activeThesis?.status === 'active' || activeThesis?.status === 'settled',
    };
  }, [activeThesis, logs]);

  return (
    <section aria-labelledby="feed-heading" className="nb-card flex flex-col p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b-3 border-[#111111] pb-4">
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
          <h2 id="feed-heading" className="mt-2 text-2xl font-bold tracking-tight">
            Multi-Agent Execution Feed
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Live reasoning stream across Bloomer, Doomer&apos;s adversarial audit, Zoomer&apos;s
            Uniswap route, and Boomer&apos;s Bloxchain auto-execute.
          </p>
        </div>

        <div className="flex items-center gap-2" role="group" aria-label="Log filter scope">
          <button
            type="button"
            onClick={() => setScope('thesis')}
            aria-pressed={scope === 'thesis'}
            className={`cursor-pointer border-2 border-[#111111] px-3 py-1.5 text-xs font-bold ${
              scope === 'thesis' ? 'bg-[var(--solar)] shadow-[2px_2px_0_#111111]' : 'bg-white'
            }`}
          >
            Selected Thesis
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            aria-pressed={scope === 'all'}
            className={`cursor-pointer border-2 border-[#111111] px-3 py-1.5 text-xs font-bold ${
              scope === 'all' ? 'bg-[var(--solar)] shadow-[2px_2px_0_#111111]' : 'bg-white'
            }`}
          >
            All Fleet Events
          </button>
        </div>
      </div>

      {/* 4-Agent Pipeline Progress Strip */}
      {activeThesis && (
        <div className="mb-4 border-2 border-[#111111] bg-[var(--surface-muted)] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span>
              Active Run: <span className="underline">{activeThesis.topic}</span> (
              {activeThesis.stance.toUpperCase()})
            </span>
            <span className="nb-badge bg-white font-mono uppercase">
              STATUS: {activeThesis.status}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { name: '1. Bloomer', sub: 'Gamma + Map', done: stageFlags.scoutDone, color: 'bg-[var(--bloom)]' },
              { name: '2. Doomer', sub: 'Critic Audit', done: stageFlags.criticDone, color: 'bg-[var(--solar)]' },
              { name: '3. Zoomer', sub: 'Uniswap + Sign', done: stageFlags.traderDone, color: 'bg-[var(--sky)]' },
              { name: '4. Boomer', sub: 'Auto-Execute', done: stageFlags.wardenDone, color: 'bg-[var(--lilac)]' },
            ].map((step) => (
              <div
                key={step.name}
                className={`border-2 border-[#111111] px-2.5 py-2 text-xs ${
                  step.done ? `${step.color} shadow-[2px_2px_0_#111111]` : 'bg-white opacity-75'
                }`}
              >
                <div className="flex items-center justify-between font-bold">
                  <span>{step.name}</span>
                  {step.done ? (
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </div>
                <div className="mt-0.5 text-[11px] font-medium">{step.sub}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Feed Items */}
      <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1">
        {filteredLogs.length === 0 ? (
          <div className="border-2 border-dashed border-[#111111] bg-[var(--surface-muted)] p-6 text-center text-sm font-medium text-[var(--ink-muted)]">
            No logs yet for this view. Deposit a thesis or switch to &ldquo;All Fleet Events&rdquo;.
          </div>
        ) : (
          filteredLogs.map((log) => {
            const roleMeta = ROLE_STYLES[log.agent_role] ?? {
              bg: 'bg-white',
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
                className={`border-2 border-[#111111] p-3.5 shadow-[3px_3px_0_#111111] ${
                  isRejected ? 'bg-[var(--doom-soft)]' : 'bg-white'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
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
                  <p className="mt-1.5 font-mono text-xs text-[#7f1d1d]">
                    Vetoed condition IDs: {rejectedIds.map((id) => truncateHex(id, 8, 6)).join(', ')}
                  </p>
                )}

                {log.tx_hash && (
                  <div className="mt-2">
                    <a
                      href={etherscanTxUrl(log.tx_hash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 border-2 border-[#111111] bg-[var(--surface-muted)] px-2 py-1 font-mono text-xs font-bold underline decoration-2 hover:bg-[var(--solar)]"
                    >
                      Sepolia Tx: {truncateHex(log.tx_hash, 10, 6)}
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
