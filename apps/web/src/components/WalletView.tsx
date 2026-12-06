'use client';

import { DaisyDoodle } from '@/components/Mascots';
import { WalletPanel } from '@/components/WalletPanel';

export function WalletView() {
  return (
    <div className="nb-enter space-y-5">
      <div>
        <span className="nb-badge mb-1.5 bg-[var(--sky-soft)] uppercase tracking-wider">
          Non-Custodial Vault
        </span>
        <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
          <span>Wallet</span>
          <DaisyDoodle className="h-5 w-5 shrink-0" />
        </h1>
        <p className="mt-0.5 text-sm font-medium text-[var(--ink-muted)]">
          Deposit crypto via Uniswap, configure bet guardrails, and withdraw USDC anytime.
        </p>
      </div>

      <WalletPanel />
    </div>
  );
}
