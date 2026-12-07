import type { Metadata } from 'next';
import Link from 'next/link';
import { DoomMascot } from '@/components/Mascots';

export const metadata: Metadata = {
  title: 'Page Not Found',
  description: 'The requested DoomOrBloom page could not be found.',
  robots: {
    index: false,
    follow: false,
  },
};

export default function NotFound() {
  return (
    <section
      aria-labelledby="not-found-heading"
      className="nb-card mx-auto max-w-xl bg-[var(--peach-soft)] p-6 text-center sm:p-8"
    >
      <div className="mx-auto flex justify-center">
        <DoomMascot variant="card" mood="oops" className="h-24 w-24" />
      </div>
      <span className="nb-badge mt-2 bg-[var(--solar)] uppercase">404 · Not Found</span>
      <h1 id="not-found-heading" className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">
        This conviction doesn&apos;t exist
      </h1>
      <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)]">
        The page you&apos;re looking for has moved or doesn&apos;t exist on DoomOrBloom.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link href="/" className="nb-btn bg-[var(--bloom)] text-sm no-underline">
          Back to Thesis
        </Link>
        <Link href="/positions" className="nb-btn bg-[var(--surface)] text-sm no-underline">
          View Positions
        </Link>
      </div>
    </section>
  );
}
