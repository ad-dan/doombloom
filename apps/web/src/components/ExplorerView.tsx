'use client';

import { AdminGate } from '@/components/AdminGate';
import { useAppState } from '@/components/AppContext';
import { EnsDirectory } from '@/components/EnsDirectory';
import { X402Tester } from '@/components/X402Tester';

export function ExplorerView() {
  const { x402Receipts, refreshSnapshot } = useAppState();

  return (
    <AdminGate
      title="ENSv2 Identity & x402 Explorer"
      description="Inspect live Sepolia ENSv2 + ERC-8004 agent resolution and test the interactive HTTP 402 Sepolia USDC paywall."
    >
      <div className="nb-enter space-y-6">
        <div>
          <span className="nb-badge mb-1.5 bg-[var(--bloom-soft)] uppercase tracking-wider">
            On-Chain Agent Identity &amp; Commerce
          </span>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            ENSv2 &amp; x402 Explorer
          </h1>
          <p className="mt-0.5 max-w-2xl text-sm font-medium text-[var(--ink-muted)]">
            Live client-side ENSv2 subname resolution via UniversalResolverV2 and machine-to-machine
            HTTP 402 payment testing.
          </p>
        </div>

        <EnsDirectory />
        <X402Tester receipts={x402Receipts} onDataUpdated={refreshSnapshot} />
      </div>
    </AdminGate>
  );
}
