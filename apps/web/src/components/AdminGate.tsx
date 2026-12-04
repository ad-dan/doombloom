'use client';

import { Lock, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useAppState } from '@/components/AppContext';

export function AdminGate({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const { adminMode, setAdminMode } = useAppState();

  if (adminMode) {
    return <>{children}</>;
  }

  return (
    <section className="nb-card mx-auto max-w-xl bg-white p-6 text-center sm:p-8">
      <div className="mx-auto flex h-12 w-12 items-center justify-center border-3 border-[#111111] bg-[var(--solar)] shadow-[3px_3px_0_#111111]">
        <Lock className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="mt-4 text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm font-medium text-[var(--ink-muted)]">{description}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => setAdminMode(true)}
          className="nb-btn bg-[var(--solar)] text-sm"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          Enable Admin Mode
        </button>
        <Link href="/" className="nb-btn bg-white text-sm no-underline">
          Back to Invest
        </Link>
      </div>
    </section>
  );
}
