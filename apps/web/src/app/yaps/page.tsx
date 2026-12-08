import type { Metadata } from 'next';
import { Suspense } from 'react';
import { YapsView } from '@/components/YapsView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Yaps',
  description: 'Create custom self-resolved YES/NO pm-AMM markets, open or invite-only.',
  path: '/yaps',
});

export default function YapsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm font-bold">Loading Yaps…</div>}>
      <YapsView />
    </Suspense>
  );
}
