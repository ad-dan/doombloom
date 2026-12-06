'use client';

import { AdminGate } from '@/components/AdminGate';
import { useAppState } from '@/components/AppContext';
import { LiveAgentFeed } from '@/components/LiveAgentFeed';
import { AgentAvatar } from '@/components/Mascots';

export function AgentsView() {
  const {
    theses,
    activeThesis,
    setSelectedThesisId,
    logs,
    realtimeStatus,
  } = useAppState();

  return (
    <AdminGate
      title="Agent Brain & Live Execution Logs"
      description="Inspect multi-agent Polymarket scanning, Doomer adversarial audits, Uniswap routing, and Boomer Bloxchain execution logs."
    >
      <div className="nb-enter space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <span className="nb-badge mb-1.5 bg-[var(--lilac-soft)] uppercase tracking-wider">
              Multi-Agent Telemetry
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Agent Brain</h1>
            <p className="mt-0.5 max-w-2xl text-sm font-medium text-[var(--ink-muted)]">
              Real-time reasoning stream across Bloomer (scout), Doomer (critic), Zoomer (trader),
              and Boomer (warden).
            </p>
          </div>

          <div className="flex -space-x-2" aria-hidden="true">
            {(['scout', 'critic', 'trader', 'warden'] as const).map((role) => (
              <AgentAvatar
                key={role}
                role={role}
                className="h-9 w-9 rounded-full shadow-[2px_2px_0_#141414]"
              />
            ))}
          </div>
        </div>

        {theses.length > 0 && (
          <div className="nb-card-sm bg-[var(--surface)] p-3">
            <div className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
              Select Conviction Run ({theses.length})
            </div>
            <div
              className="flex gap-2 overflow-x-auto pb-1"
              role="group"
              aria-label="Filter agent feed by thesis"
            >
              {theses.map((t) => {
                const selected = activeThesis?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedThesisId(t.id)}
                    aria-pressed={selected}
                    className={`nb-pill-chip flex-none ${
                      selected
                        ? t.stance === 'doom'
                          ? 'bg-[var(--doom)]'
                          : 'bg-[var(--bloom)]'
                        : 'bg-[var(--surface-muted)]/60 hover:bg-[var(--solar-soft)]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full border border-[#141414] ${
                        t.stance === 'doom' ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                      }`}
                    />
                    <span>{t.topic}</span>
                    <span className="font-mono text-[10px] uppercase opacity-75">
                      {t.stance} · {t.status}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <LiveAgentFeed
          activeThesis={activeThesis}
          logs={logs}
          realtimeStatus={realtimeStatus}
        />
      </div>
    </AdminGate>
  );
}
