'use client';

import { DaisyDoodle } from '@/components/Mascots';
import { WalletPanel } from '@/components/WalletPanel';

export default function WalletPage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="inline-flex items-center gap-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
          <span>Wallet</span>
          <DaisyDoodle className="h-5 w-5 shrink-0" />
        </h1>
        <p className="mt-0.5 text-sm font-medium text-[var(--ink-muted)]">
          Deposit crypto, set bet limits, and withdraw USDC anytime.
        </p>
      </div>

      <WalletPanel />
    </div>
  );
}
