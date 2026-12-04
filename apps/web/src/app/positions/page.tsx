'use client';

import { useAppState } from '@/components/AppContext';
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
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Positions</h1>
        <p className="max-w-2xl text-sm font-medium text-[var(--ink-muted)] sm:text-base">
          Your topic convictions, current position values, and live P&amp;L in one place.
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
