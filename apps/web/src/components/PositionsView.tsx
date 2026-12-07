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
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <span className="nb-badge mb-1.5 bg-[var(--lilac-soft)] uppercase tracking-wider">
            Live Portfolio
          </span>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
            <span>Positions</span>
            <SquiggleTrend className="h-5 w-8 shrink-0" />
          </h1>
          <p className="mt-0.5 text-sm font-medium text-[var(--ink-muted)]">
            Live mark-to-market values, early pm-AMM curve exits, and Devnet settlement claims.
          </p>
        </div>
      </div>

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
