'use client';

import { useAppState } from '@/components/AppContext';
import { SquiggleTrend } from '@/components/Mascots';
import { PositionsBoard } from '@/components/PositionsBoard';

export function PositionsView() {
  const {
    adminMode,
    theses,
    positions,
    marketsByKey,
    isLoadingSnapshot,
    refreshSnapshot,
  } = useAppState();

  return (
    <div className="nb-enter space-y-5">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
        <span>Portfolio</span>
        <SquiggleTrend className="h-5 w-8 shrink-0" />
      </h1>

      <PositionsBoard
        theses={theses}
        positions={positions}
        marketsByKey={marketsByKey}
        adminMode={adminMode}
        isLoadingSnapshot={isLoadingSnapshot}
        onDataUpdated={refreshSnapshot}
      />
    </div>
  );
}
