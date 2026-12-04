'use client';

import { useAppState } from '@/components/AppContext';
import { PositionBasket } from '@/components/PositionBasket';

export default function PortfolioPage() {
  const {
    adminMode,
    theses,
    activeThesis,
    setSelectedThesisId,
    positions,
    refreshSnapshot,
  } = useAppState();

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Portfolio</h1>
        <p className="max-w-2xl text-sm font-medium text-[var(--ink-muted)] sm:text-base">
          Track live Polymarket odds, entry prices, and unrealized P&amp;L across active and
          settled conviction baskets.
        </p>
      </div>

      <PositionBasket
        theses={theses}
        activeThesis={activeThesis}
        onSelectThesis={setSelectedThesisId}
        positions={positions}
        adminMode={adminMode}
        onDataUpdated={refreshSnapshot}
      />
    </div>
  );
}
