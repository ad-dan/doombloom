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
      <span className="nb-badge mt-2 bg-[var(--solar)] uppercase">Unexpected Error</span>
      <h1 id="route-error-heading" className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">
        Something tripped the guardrail
      </h1>
      <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)]">
        We hit a temporary rendering issue. Try reloading this view or return to Invest.
      </p>
      {digest && (
        <p className="mt-2 font-mono text-xs text-[var(--ink-muted)]">Reference: {digest}</p>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button type="button" onClick={() => retry()} className="nb-btn bg-[var(--solar)] text-sm">
          Try again
        </button>
        <Link href="/" className="nb-btn bg-[var(--surface)] text-sm no-underline">
          Back to Invest
        </Link>
      </div>
    </section>
  );
}
