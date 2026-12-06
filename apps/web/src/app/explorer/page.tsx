import type { Metadata } from 'next';
import { ExplorerView } from '@/components/ExplorerView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'ENSv2 & x402 Explorer',
  description:
    'Explore live Sepolia ENSv2 agent resolution via UniversalResolverV2, ERC-8004 identity records, and HTTP 402 USDC micropayments.',
  path: '/explorer',
});

export default function ExplorerPage() {
  return <ExplorerView />;
}
