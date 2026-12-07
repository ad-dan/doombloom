import type { Metadata } from 'next';
import { PositionsView } from '@/components/PositionsView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Portfolio',
  description: 'Track your active and settled positions.',
  path: '/positions',
});

export default function PositionsPage() {
  return <PositionsView />;
}
