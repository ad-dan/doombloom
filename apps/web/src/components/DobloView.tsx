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
    selectedThesisId,
    positions,
    logs,
  } = useAppState();

  const [pendingTrade, setPendingTrade] = useState<PendingPreparedTrade | null>(null);

  const trackerThesis = useMemo(() => {
    if (selectedThesisId) {
      const explicit = theses.find((t) => t.id === selectedThesisId);
      if (explicit) return explicit;
    }
    const quickTheses = theses.filter((t) => (t.entry_mode ?? 'quick') === 'quick');
    if (walletAddress) {
      const openingQuick = quickTheses.find(
        (t) =>
          t.user_address === walletAddress &&
          (t.status === 'queued' || t.status === 'analyzing' || t.status === 'swapping'),
      );
      if (openingQuick) return openingQuick;
    }
    return adminMode ? quickTheses[0] ?? theses[0] ?? null : null;
  }, [adminMode, selectedThesisId, theses, walletAddress]);

  return (
    <div className="nb-enter space-y-6">
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
        <span>Pick </span>
        <span className="nb-sticker-word mx-0.5 -rotate-2 bg-[var(--doom)] text-[var(--ink)]">
          Doom
        </span>
        <span> or </span>
        <span className="nb-sticker-word mx-0.5 rotate-1 bg-[var(--bloom)] text-[var(--ink)]">
          Bloom
        </span>
        <DaisyDoodle className="ms-1.5 inline-block h-6 w-6 align-text-bottom" />
      </h1>

      <div className="space-y-3">
        <DobloComposer onPreparedTrade={setPendingTrade} />

        {trackerThesis && (
          <ActiveTradeTracker
            activeThesis={trackerThesis}
            positions={positions}
            logs={logs}
            adminMode={adminMode}
          />
        )}
      </div>

      <SocialConvictionFeed
        onPreparedTrade={setPendingTrade}
        entryModeFilter="quick"
        heading="Recent Calls"
        subtitle="APE backs the call. FADE bets against it."
        emptyPrompt="No calls yet."
      />

      <TradeConfirmDialog
        pending={pendingTrade}
        onClose={() => setPendingTrade(null)}
      />
    </div>
  );
}
