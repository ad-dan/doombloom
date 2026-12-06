'use client';

import { useMemo } from 'react';
import { useConnection } from 'wagmi';
import { ActiveTradeTracker } from '@/components/ActiveTradeTracker';
import { useAppState } from '@/components/AppContext';
import { DepositCard, type SubmittedDepositNotice } from '@/components/DepositCard';
import { DaisyDoodle } from '@/components/Mascots';
import { fetchDashboardSnapshot } from '@/lib/supabase';

export function InvestView() {
  const { address, isConnected } = useConnection();
  const {
    adminMode,
    theses,
    activeThesis,
    selectedThesisId,
    positions,
    logs,
    health,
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
    <div className="nb-enter space-y-5">
      {/* Editorial Cover-Style Header */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="nb-badge bg-[var(--solar)] uppercase tracking-wider">
            Conviction Markets
          </span>
          <span className="nb-badge bg-[var(--bloom-soft)]">
            <span
              className={`h-2 w-2 rounded-full border border-[#141414] ${
                health?.ok ? 'nb-pulse-ring bg-[#22c55e]' : 'bg-[var(--solar)]'
              }`}
              aria-hidden="true"
            />
            4 Agents Live
          </span>
        </div>

        <h1 className="text-2xl font-extrabold tracking-tight sm:text-4xl">
          <span>Pick a topic. Bet </span>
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
          Four agents find live markets, filter risk, and manage your stake automatically.
        </p>
      </div>

      {/* Main Trading Deck + Live Agent Relay */}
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
