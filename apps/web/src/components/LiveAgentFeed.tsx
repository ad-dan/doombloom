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
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { AgentAvatar } from '@/components/Mascots';
import { formatTimeAgo, solanaExplorerTxUrl, truncateAddress } from '@/lib/format';

interface LiveAgentFeedProps {
  activeThesis: ThesisRecord | null;
  logs: AgentLogRecord[];
  realtimeStatus: string;
}

const ROLE_STYLES: Record<AgentRole, { bg: string; label: string }> = {
  scout: { bg: 'bg-[var(--bloom)]', label: 'Bloomer' },
  critic: { bg: 'bg-[var(--solar)]', label: 'Doomer' },
  trader: { bg: 'bg-[var(--sky)]', label: 'Zoomer' },
  warden: { bg: 'bg-[var(--lilac)]', label: 'Boomer' },
};

const EVENT_LABELS: Record<AgentEventType, string> = {
  gamma_scan: 'Found markets',
  llm_mapping: 'Matched markets',
  critic_audit: 'Checked',
  pm_amm_seed: 'Pool opened',
  pm_amm_swap: 'Bet placed',
  pm_amm_sell: 'Sold',
  pm_amm_claim: 'Claimed',
  stan_deposit: 'Backed topic',
  stan_claim: 'Fees claimed',
  stan_exit: 'Withdrew',
  stan_fee: 'Fee earned',
  stan_rotate: 'Moved to new market',
  faucet_mint: 'Test USDC',
  wallet_deposit: 'Deposit',
  wallet_withdraw: 'Withdraw',
  settlement: 'Settled',
  thesis_seed: 'Daily take',
};

function EventIcon({ type }: { type: AgentEventType }) {
  switch (type) {
    case 'critic_audit':
      return <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'pm_amm_seed':
    case 'settlement':
      return <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'pm_amm_swap':
    case 'pm_amm_sell':
    case 'pm_amm_claim':
    case 'stan_deposit':
    case 'stan_claim':
    case 'stan_exit':
    case 'stan_fee':
    case 'stan_rotate':
    case 'faucet_mint':
    case 'wallet_deposit':
    case 'wallet_withdraw':
      return <Coins className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'llm_mapping':
    case 'thesis_seed':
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
  const [scope, setScope] = useState<'thesis' | 'all'>('all');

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
        has('pm_amm_swap') ||
        activeThesis?.status === 'active' ||
        activeThesis?.status === 'settled',
      wardenDone:
        has('pm_amm_seed') ||
        activeThesis?.status === 'active' ||
        activeThesis?.status === 'settled',
    };
  }, [activeThesis, logs]);

  return (
    <section aria-labelledby="feed-heading" className="nb-terminal flex flex-col p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--term-border)] pb-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 id="feed-heading" className="text-xl font-extrabold tracking-tight text-[var(--term-ink)]">
            Live Updates
          </h2>
          <span
            className={`nb-terminal-pill ${
              realtimeStatus === 'SUBSCRIBED'
                ? 'border-[var(--bloom)]/45 bg-[var(--term-surface)] text-[var(--bloom)]'
                : 'bg-[var(--term-surface)] text-[var(--term-ink-muted)]'
            }`}
          >
            <Radio className="h-3 w-3" aria-hidden="true" />
            {realtimeStatus === 'SUBSCRIBED' ? 'Live' : 'Syncing'}
          </span>
        </div>

        <div className="flex items-center gap-2" role="group" aria-label="Log scope">
          <button
            type="button"
            onClick={() => setScope('thesis')}
            aria-pressed={scope === 'thesis'}
            className="nb-terminal-btn"
          >
            Selected
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            aria-pressed={scope === 'all'}
            className="nb-terminal-btn"
          >
            All
          </button>
        </div>
      </div>

      {scope === 'thesis' && activeThesis && (
        <div className="mb-4 rounded-2xl border border-[var(--term-border)] bg-[var(--term-surface)]/80 p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span className="flex items-center gap-1.5">
              <span className="rounded-full border border-[var(--term-border-strong)] bg-[var(--term-bg)] px-2.5 py-0.5 font-extrabold text-[var(--term-ink)]">
                {activeThesis.topic}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase text-[var(--ink)] ${
                  activeThesis.stance === 'doom' ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                }`}
              >
                {activeThesis.stance}
              </span>
            </span>
            <span className="nb-terminal-pill bg-[var(--term-bg)] uppercase text-[var(--term-ink-muted)]">
              {activeThesis.status}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            {(
              [
                { role: 'scout', name: '1. Bloomer', sub: 'Match', done: stageFlags.scoutDone },
                { role: 'critic', name: '2. Doomer', sub: 'Review', done: stageFlags.criticDone },
                { role: 'trader', name: '3. Zoomer', sub: 'Trade', done: stageFlags.traderDone },
                { role: 'warden', name: '4. Boomer', sub: 'Settle', done: stageFlags.wardenDone },
              ] as const
            ).map((step, idx) => (
              <div key={step.role} className="flex items-center gap-1.5">
                <div
                  className={`flex flex-1 items-center gap-2 rounded-xl border px-2.5 py-2 text-xs ${
                    step.done
                      ? 'border-[var(--bloom)]/45 bg-[var(--term-bg)] text-[var(--term-ink)]'
                      : 'border-[var(--term-border)] bg-[var(--term-bg)]/50 text-[var(--term-ink-muted)] opacity-65'
                  }`}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] p-0.5">
                    <AgentAvatar role={step.role} className="h-6 w-6" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1 font-extrabold">
                      <span className="truncate">{step.name}</span>
                      {step.done ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--bloom)]" aria-hidden="true" />
                      ) : (
                        <Activity className="h-3.5 w-3.5 shrink-0 text-[var(--term-ink-muted)]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="truncate text-[11px] font-semibold text-[var(--term-ink-muted)]">
                      {step.sub}
                    </div>
                  </div>
                </div>
                {idx < 3 && (
                  <ArrowRight
                    className="hidden h-3.5 w-3.5 shrink-0 text-[var(--term-ink-muted)] sm:block"
                    aria-hidden="true"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="max-h-[540px] space-y-2.5 overflow-y-auto pr-1">
        {filteredLogs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--term-border-strong)] bg-[var(--term-surface)] p-6 text-center text-sm font-semibold text-[var(--term-ink-muted)]">
            No activity yet.
          </div>
        ) : (
          filteredLogs.map((log) => {
            const roleMeta = ROLE_STYLES[log.agent_role] ?? {
              bg: 'bg-[var(--surface)]',
              label: AGENT_DISPLAY_NAMES[log.agent_role] ?? log.agent_role,
            };
            const verdict =
              typeof log.metadata?.verdict === 'string' ? log.metadata.verdict : null;
            const rejectedIds = Array.isArray(log.metadata?.rejectedConditionIds)
              ? (log.metadata.rejectedConditionIds as string[])
              : [];

            return (
              <article
                key={log.id}
                className="nb-terminal-row flex items-start gap-3 p-3.5"
              >
                <span className="mt-0.5 hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] p-0.5 sm:flex">
                  <AgentAvatar role={log.agent_role} className="h-7 w-7" />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--ink)] ${roleMeta.bg}`}
                      >
                        {roleMeta.label}
                      </span>
                      <span className="nb-terminal-pill bg-[var(--term-bg)] text-[var(--term-ink-muted)]">
                        <EventIcon type={log.event_type} />
                        {EVENT_LABELS[log.event_type] ?? log.event_type}
                      </span>
                      {verdict && (
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-[var(--ink)] ${
                            verdict === 'APPROVED'
                              ? 'bg-[var(--bloom)]'
                              : verdict === 'ADJUSTED'
                                ? 'bg-[var(--solar)]'
                                : 'bg-[var(--doom)]'
                          }`}
                        >
                          {verdict}
                        </span>
                      )}
                    </div>
                    <time
                      dateTime={log.created_at}
                      className="font-mono text-[11px] font-medium text-[var(--term-ink-muted)] tabular-nums"
                    >
                      {formatTimeAgo(log.created_at)}
                    </time>
                  </div>

                  <p className="mt-2 text-sm font-medium leading-snug text-[var(--term-ink)]">
                    {log.message}
                  </p>

                  {rejectedIds.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#fca5a5]">
                      <span className="font-bold">Skipped:</span>
                      {rejectedIds.map((id) => (
                        <span
                          key={id}
                          className="rounded-full border border-[#f87171]/40 bg-[var(--term-bg)] px-2 py-0.5"
                        >
                          {truncateAddress(id, 8, 6)}
                        </span>
                      ))}
                    </div>
                  )}

                  {log.tx_hash && (
                    <div className="mt-2">
                      <a
                        href={solanaExplorerTxUrl(log.tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="nb-terminal-pill bg-[var(--term-bg)] text-[var(--sky)] transition-colors hover:border-[var(--sky)] hover:text-[var(--term-ink)]"
                      >
                        Tx {truncateAddress(log.tx_hash, 8, 6)}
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
