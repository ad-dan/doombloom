'use client';

import { useMemo, useState } from 'react';
import { ActiveTradeTracker } from '@/components/ActiveTradeTracker';
import { useAppState } from '@/components/AppContext';
import { DaisyDoodle } from '@/components/Mascots';
import { SocialConvictionFeed } from '@/components/SocialConvictionFeed';
import { ThesisComposer } from '@/components/ThesisComposer';
import {
  TradeConfirmDialog,
  type PendingPreparedTrade,
} from '@/components/TradeConfirmDialog';

export function InvestView() {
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
    if (walletAddress) {
      const userTheses = theses.filter((t) => t.user_address === walletAddress);
      if (userTheses.length > 0) return userTheses[0];
    }
    return adminMode ? activeThesis : theses[0] ?? null;
  }, [activeThesis, adminMode, selectedThesisId, theses, walletAddress]);

  return (
    <div className="nb-enter space-y-7">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="nb-badge bg-[var(--solar-soft)]">
            <span
              className={`h-2 w-2 rounded-full border border-[#141414] ${
                health?.ok ? 'nb-pulse-ring bg-[#22c55e]' : 'bg-[var(--solar)]'
              }`}
              aria-hidden="true"
            />
            Thesis Lab · 4 Agents Live
          </span>
          {typeof health?.activeDevnetMarketsCount === 'number' && (
            <span className="nb-badge bg-[var(--sky-soft)] font-mono">
              {health.activeDevnetMarketsCount} Active pm-AMM Pools
            </span>
          )}
        </div>

        <h1 className="text-2xl font-extrabold tracking-tight sm:text-4xl">
          <span>Post a thesis. Bet </span>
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
          Publish tweet-style market takes for free, compile multi-leg pm-AMM baskets, and let the crowd APE or FADE.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <ThesisComposer onPreparedTrade={setPendingTrade} />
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

      <SocialConvictionFeed onPreparedTrade={setPendingTrade} />

      <TradeConfirmDialog
        pending={pendingTrade}
        onClose={() => setPendingTrade(null)}
      />
    </div>
  );
}
