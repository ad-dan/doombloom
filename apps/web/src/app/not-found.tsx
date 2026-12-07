import type { Metadata } from 'next';
import Link from 'next/link';
import { DoomMascot } from '@/components/Mascots';

export const metadata: Metadata = {
  title: 'Page Not Found',
  description: 'The requested Doblo page could not be found.',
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
      <span className="nb-badge mt-2 bg-[var(--solar)] uppercase">404</span>
      <h1 id="not-found-heading" className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">
        Page not found
      </h1>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link href="/thesis" className="nb-btn bg-[var(--bloom)] text-sm no-underline">
          Back to Thesis
        </Link>
        <Link href="/positions" className="nb-btn bg-[var(--surface)] text-sm no-underline">
          Portfolio
        </Link>
      </div>
    </section>
  );
}
