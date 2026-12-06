import type { Metadata } from 'next';
import { PositionsView } from '@/components/PositionsView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Positions',
  description:
    'Track live values, stakes, settlement status, and P&L across your Doom and Bloom conviction positions.',
  path: '/positions',
});

export default function PositionsPage() {
  return <PositionsView />;
}
