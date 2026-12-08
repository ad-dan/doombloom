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
    <section className="nb-card mx-auto max-w-xl bg-[var(--lilac-soft)] p-6 text-center sm:p-8">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border-2 border-[var(--border)] bg-[var(--solar)] shadow-[3px_3px_0_var(--shadow-color)]">
        <Lock className="h-5 w-5" aria-hidden="true" />
      </div>
      <h1 className="mt-4 text-2xl font-extrabold tracking-tight">{title}</h1>
      <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)]">{description}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => setAdminMode(true)}
          className="nb-btn bg-[var(--solar)] text-sm"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          Enable Admin Mode
        </button>
        <Link href="/thesis" className="nb-btn bg-[var(--surface)] text-sm no-underline">
          Back to Thesis
        </Link>
      </div>
    </section>
  );
}
