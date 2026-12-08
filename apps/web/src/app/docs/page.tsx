import type { Metadata } from 'next';
import { DocsView } from '@/components/DocsView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Docs',
  description:
    'How Doblo works: Thesis baskets, Doom or Bloom trades, Stan topic liquidity, the 4-agent pipeline, and pm-AMM mechanics on Solana Devnet.',
  path: '/docs',
});

export default function DocsPage() {
  return <DocsView />;
}
