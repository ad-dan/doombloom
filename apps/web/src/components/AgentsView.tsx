'use client';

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
    <div className="nb-enter space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Live Activity</h1>

        <div className="flex -space-x-2" aria-hidden="true">
          {(['scout', 'critic', 'trader', 'warden'] as const).map((role) => (
            <AgentAvatar
              key={role}
              role={role}
              className="h-8 w-8 rounded-full shadow-[2px_2px_0_var(--shadow-color)]"
            />
          ))}
        </div>
      </div>

      {theses.length > 0 && (
        <div className="nb-card-sm bg-[var(--surface)] p-3">
          <div className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
            Filter by take ({theses.length})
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
                    className={`h-2 w-2 rounded-full border border-[var(--border)] ${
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
  );
}
