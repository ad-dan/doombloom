'use client';

import { useMemo } from 'react';
import { useConnection } from 'wagmi';
import { ActiveTradeTracker } from '@/components/ActiveTradeTracker';
import { useAppState } from '@/components/AppContext';
import { DepositCard, type SubmittedDepositNotice } from '@/components/DepositCard';
import { DaisyDoodle } from '@/components/Mascots';
import { fetchDashboardSnapshot } from '@/lib/supabase';

export default function InvestPage() {
  const { address, isConnected } = useConnection();
  const {
    adminMode,
    theses,
    activeThesis,
    selectedThesisId,
    positions,
    logs,
    setSelectedThesisId,
    refreshSnapshot,
    refreshHealth,
  } = useAppState();

  const trackerThesis = useMemo(() => {
    if (isConnected && address) {
      const normalized = address.toLowerCase();
      const userTheses = theses.filter(
        (t) => t.user_address.toLowerCase() === normalized,
      );
      if (userTheses.length > 0) {
        return userTheses.find((t) => t.id === selectedThesisId) ?? userTheses[0];
      }
      return adminMode ? activeThesis : null;
    }
    return adminMode ? activeThesis : null;
  }, [activeThesis, address, adminMode, isConnected, selectedThesisId, theses]);

  const handleThesisSubmitted = async (notice: SubmittedDepositNotice) => {
    await refreshSnapshot();
    if (notice.thesisId) {
      setSelectedThesisId(notice.thesisId);
    } else if (notice.onchainThesisId) {
      const snap = await fetchDashboardSnapshot(address);
      const matched = snap.theses.find(
        (t) => t.onchain_thesis_id.toLowerCase() === notice.onchainThesisId?.toLowerCase(),
      );
      if (matched) setSelectedThesisId(matched.id);
    }
    void refreshHealth();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="inline-flex items-center gap-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
            <span>Invest in Your Conviction</span>
            <DaisyDoodle className="h-6 w-6 shrink-0" />
          </h1>
          <p className="mt-0.5 text-sm font-medium text-[var(--ink-muted)]">
            Topic → Doom or Bloom → Amount → Invest
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <DepositCard adminMode={adminMode} onThesisSubmitted={handleThesisSubmitted} />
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
    </div>
  );
}
