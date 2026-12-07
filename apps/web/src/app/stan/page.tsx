import type { Metadata } from 'next';
import { Suspense } from 'react';
import { StanView } from '@/components/StanView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Stan',
  description:
    'Back a topic across its live Paradigm pm-AMM pools in 1 click, earn 1% creator swap fees from both Doom and Bloom bets, and exit to USDC anytime.',
  path: '/stan',
});

export default function StanPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm font-bold">Loading Stan…</div>}>
      <StanView />
    </Suspense>
  );
}
