'use client';

import { WalletPanel } from '@/components/WalletPanel';

export default function WalletPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Wallet</h1>
        <p className="max-w-2xl text-sm font-medium text-[var(--ink-muted)] sm:text-base">
          Deposit supported cryptocurrencies, set your min and max bet limits, and withdraw your
          winnings anytime.
        </p>
      </div>

      <WalletPanel />
    </div>
  );
}
