'use client';

import { AdminGate } from '@/components/AdminGate';
import { useAppState } from '@/components/AppContext';
import { LiveAgentFeed } from '@/components/LiveAgentFeed';

export default function AgentsPage() {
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
      <div className="space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Agent Brain</h1>
          <p className="max-w-2xl text-sm font-medium text-[var(--ink-muted)]">
            Real-time telemetry across Bloomer (scout), Doomer (critic), Zoomer (trader), and
            Boomer (warden).
          </p>
        </div>

        {theses.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Filter agent feed by thesis"
          >
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--ink-muted)]">
              Thesis Run:
            </span>
            {theses.map((t) => {
              const selected = activeThesis?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedThesisId(t.id)}
                  aria-pressed={selected}
                  className={`cursor-pointer border-2 border-[#111111] px-3 py-1.5 text-xs font-bold ${
                    selected
                      ? t.stance === 'doom'
                        ? 'bg-[var(--doom)] shadow-[3px_3px_0_#111111]'
                        : 'bg-[var(--bloom)] shadow-[3px_3px_0_#111111]'
                      : 'bg-white hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  {t.topic} · {t.stance.toUpperCase()} ({t.status})
                </button>
              );
            })}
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
