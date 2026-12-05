'use client';

import { useAppState } from '@/components/AppContext';
import { SquiggleTrend } from '@/components/Mascots';
import { PositionsBoard } from '@/components/PositionsBoard';

export default function PositionsPage() {
  const {
    adminMode,
    theses,
    positions,
    isLoadingSnapshot,
    refreshSnapshot,
  } = useAppState();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="inline-flex items-center gap-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
          <span>Positions</span>
          <SquiggleTrend className="h-5 w-8 shrink-0" />
        </h1>
        <p className="mt-0.5 text-sm font-medium text-[var(--ink-muted)]">
          Live values, stakes, and P&amp;L across your convictions.
        </p>
      </div>

      <PositionsBoard
        theses={theses}
        positions={positions}
        adminMode={adminMode}
        isLoadingSnapshot={isLoadingSnapshot}
        onDataUpdated={refreshSnapshot}
      />
    </div>
  );
}
