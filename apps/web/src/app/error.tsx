'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { DoomMascot } from '@/components/Mascots';

export default function Error({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest =
    typeof error === 'object' &&
    error !== null &&
    'digest' in error &&
    typeof (error as { digest?: unknown }).digest === 'string'
      ? (error as { digest: string }).digest
      : null;

  return (
    <section
      aria-labelledby="route-error-heading"
      className="nb-card mx-auto max-w-xl bg-[var(--doom-soft)] p-6 text-center sm:p-8"
    >
      <div className="mx-auto flex justify-center">
        <DoomMascot variant="card" mood="oops" className="h-24 w-24" />
      </div>
      <h1 id="route-error-heading" className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">
        Something went wrong
      </h1>
      <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)]">
        Try reloading or go back.
      </p>
      {digest && (
        <p className="mt-2 font-mono text-xs text-[var(--ink-muted)]">Reference: {digest}</p>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button type="button" onClick={() => retry()} className="nb-btn bg-[var(--solar)] text-sm">
          Try again
        </button>
        <Link href="/thesis" className="nb-btn bg-[var(--surface)] text-sm no-underline">
          Back to Thesis
        </Link>
      </div>
    </section>
  );
}
