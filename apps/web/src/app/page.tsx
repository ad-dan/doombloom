'use client';

import { ActiveTradeTracker } from '@/components/ActiveTradeTracker';
import { useAppState } from '@/components/AppContext';
import { DepositCard, type SubmittedDepositNotice } from '@/components/DepositCard';
import { fetchDashboardSnapshot } from '@/lib/supabase';

export default function InvestPage() {
  const {
    adminMode,
    activeThesis,
    positions,
    logs,
    setSelectedThesisId,
    refreshSnapshot,
    refreshHealth,
  } = useAppState();

  const handleThesisSubmitted = async (notice: SubmittedDepositNotice) => {
    await refreshSnapshot();
    if (notice.thesisId) {
      setSelectedThesisId(notice.thesisId);
    } else if (notice.onchainThesisId) {
      const snap = await fetchDashboardSnapshot();
      const matched = snap.theses.find(
        (t) => t.onchain_thesis_id.toLowerCase() === notice.onchainThesisId?.toLowerCase(),
      );
      if (matched) setSelectedThesisId(matched.id);
    }
    void refreshHealth();
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Back your conviction in one click.
        </h1>
        <p className="max-w-2xl text-sm font-medium text-[var(--ink-muted)] sm:text-base">
          Pick a topic and direction. Our automated system finds liquid prediction markets, checks
          risk framing, and builds a diversified basket for you.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <DepositCard adminMode={adminMode} onThesisSubmitted={handleThesisSubmitted} />
        </div>
        <div className="lg:col-span-5">
          <ActiveTradeTracker
            activeThesis={activeThesis}
            positions={positions}
            logs={logs}
            adminMode={adminMode}
          />
        </div>
      </div>
    </div>
  );
}
