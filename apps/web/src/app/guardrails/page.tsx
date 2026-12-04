'use client';

import { AdminGate } from '@/components/AdminGate';
import { useAppState } from '@/components/AppContext';
import { RogueActionDemo } from '@/components/RogueActionDemo';

export default function GuardrailsPage() {
  const { activeThesis, logs, health, refreshSnapshot, refreshHealth } = useAppState();

  return (
    <AdminGate
      title="Bloxchain Guardrails & Security"
      description="Inspect the Shared Bloxchain Account, GuardController target/selector whitelists, and trigger live rogue-action rejection proofs on Sepolia."
    >
      <div className="space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Bloxchain Guardrails
          </h1>
          <p className="max-w-2xl text-sm font-medium text-[var(--ink-muted)]">
            Non-custodial on-chain enforcement via RuntimeRBAC and GuardController, plus live
            Allowed vs. Rejected transaction proofs.
          </p>
        </div>

        <RogueActionDemo
          activeThesis={activeThesis}
          logs={logs}
          healthBalances={health?.balances ?? null}
          onDataUpdated={async () => {
            await refreshSnapshot();
            await refreshHealth();
          }}
        />
      </div>
    </AdminGate>
  );
}
