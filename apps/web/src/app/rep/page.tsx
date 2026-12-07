import type { Metadata } from 'next';
import { RepView } from '@/components/RepView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Resolver Reputation',
  description:
    'Top eligible Solana pm-AMM market resolvers ranked by reputation score.',
  path: '/rep',
});

export default function RepPage() {
  return <RepView />;
}
