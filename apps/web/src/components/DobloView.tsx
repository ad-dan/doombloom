'use client';

import { useMemo, useState } from 'react';
import { ActiveTradeTracker } from '@/components/ActiveTradeTracker';
import { useAppState } from '@/components/AppContext';
import { DobloComposer } from '@/components/DobloComposer';
import { DaisyDoodle } from '@/components/Mascots';
import { SocialConvictionFeed } from '@/components/SocialConvictionFeed';
import {
  TradeConfirmDialog,
  type PendingPreparedTrade,
} from '@/components/TradeConfirmDialog';

export function DobloView() {
  const {
    adminMode,
    walletAddress,
    theses,
    activeThesis,
    selectedThesisId,
    positions,
    logs,
    health,
  } = useAppState();

  const [pendingTrade, setPendingTrade] = useState<PendingPreparedTrade | null>(null);

  const trackerThesis = useMemo(() => {
    if (selectedThesisId) {
      const explicit = theses.find((t) => t.id === selectedThesisId);
      if (explicit) return explicit;
    }
    const quickTheses = theses.filter((t) => (t.entry_mode ?? 'quick') === 'quick');
    if (walletAddress) {
      const userQuick = quickTheses.find((t) => t.user_address === walletAddress);
      if (userQuick) return userQuick;
    }
    if (quickTheses.length > 0) return quickTheses[0];
    return adminMode ? activeThesis : theses[0] ?? null;
  }, [activeThesis, adminMode, selectedThesisId, theses, walletAddress]);

  return (
    <div className="nb-enter space-y-7">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="nb-badge bg-[var(--bloom-soft)]">
            <span
              className={`h-2 w-2 rounded-full border border-[#141414] ${
                health?.ok ? 'nb-pulse-ring bg-[#22c55e]' : 'bg-[var(--solar)]'
              }`}
              aria-hidden="true"
            />
            Doblo · Single Conviction
          </span>
          {typeof health?.activeDevnetMarketsCount === 'number' && (
            <span className="nb-badge bg-[var(--sky-soft)] font-mono">
              {health.activeDevnetMarketsCount} Active pm-AMM Pools
            </span>
          )}
        </div>

        <h1 className="text-2xl font-extrabold tracking-tight sm:text-4xl">
          <span>Pick a topic. Go </span>
          <span className="nb-sticker-word mx-0.5 -rotate-2 bg-[var(--doom)] text-[var(--ink)]">
            Doom
          </span>
          <span> or </span>
          <span className="nb-sticker-word mx-0.5 rotate-1 bg-[var(--bloom)] text-[var(--ink)]">
            Bloom
          </span>
          <DaisyDoodle className="ms-1.5 inline-block h-6 w-6 align-text-bottom sm:h-7 sm:w-7" />
        </h1>

        <p className="max-w-2xl text-sm font-medium text-[var(--ink-muted)]">
          Lock in a direct single-conviction basket in one Phantom click — powered by live Polymarket topics and Paradigm pm-AMM pools.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <DobloComposer onPreparedTrade={setPendingTrade} />
        </div>
        <div className="lg:col-span-5">
          <ActiveTradeTracker
            activeThesis={trackerThesis}
            positions={positions}
            logs={logs}
            adminMode={adminMode}
          />
        </div>
      </div>

      <SocialConvictionFeed
        onPreparedTrade={setPendingTrade}
        entryModeFilter="quick"
        badgeLabel="Doblo Plays"
        heading="Recent Single-Conviction Plays"
        subtitle="Join a topic play with APE or take the contrarian side with FADE."
        emptyPrompt="Deploy a single conviction above or switch filters to see plays."
      />

      <TradeConfirmDialog
        pending={pendingTrade}
        onClose={() => setPendingTrade(null)}
      />
    </div>
  );
}
