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
    if (walletAddress) {
      const opening = theses.find(
        (t) =>
          t.user_address === walletAddress &&
          (t.status === 'queued' || t.status === 'analyzing' || t.status === 'swapping'),
      );
      if (opening) return opening;
    }
    return adminMode ? theses[0] ?? null : null;
  }, [adminMode, selectedThesisId, theses, walletAddress]);

  return (
    <div className="nb-enter space-y-6">
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
        <span>Post a thesis</span>
        <DaisyDoodle className="ms-1.5 inline-block h-6 w-6 align-text-bottom" />
      </h1>

      <div className="space-y-3">
        <ThesisComposer onPreparedTrade={setPendingTrade} />

        {trackerThesis && (
          <ActiveTradeTracker
            activeThesis={trackerThesis}
            positions={positions}
            logs={logs}
            adminMode={adminMode}
          />
        )}
      </div>

      <SocialConvictionFeed onPreparedTrade={setPendingTrade} />

      <TradeConfirmDialog
        pending={pendingTrade}
        onClose={() => setPendingTrade(null)}
      />
    </div>
  );
}
