'use client';

import { AdminGate } from '@/components/AdminGate';
import { useAppState } from '@/components/AppContext';
import { RogueActionDemo } from '@/components/RogueActionDemo';

export function GuardrailsView() {
  const { activeThesis, logs, health, refreshSnapshot, refreshHealth } = useAppState();

  return (
    <AdminGate
      title="Bloxchain Guardrails & Security"
      description="Inspect the Shared Bloxchain Account, GuardController target/selector whitelists, and trigger live rogue-action rejection proofs on Sepolia."
    >
      <div className="nb-enter space-y-5">
        <div>
          <span className="nb-badge mb-1.5 bg-[var(--sky-soft)] uppercase tracking-wider">
            On-Chain Policy Firewall
          </span>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            Bloxchain Guardrails
          </h1>
          <p className="mt-0.5 max-w-2xl text-sm font-medium text-[var(--ink-muted)]">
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
