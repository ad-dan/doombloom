import type { Metadata } from 'next';
import { Suspense } from 'react';
import { StanView } from '@/components/StanView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Stan',
  description: 'Back a topic with liquidity and earn 1% fees on every trade.',
  path: '/stan',
});

export default function StanPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm font-bold">Loading Stan…</div>}>
      <StanView />
    </Suspense>
  );
}
