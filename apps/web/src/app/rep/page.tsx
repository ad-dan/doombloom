import type { Metadata } from 'next';
import { RepView } from '@/components/RepView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Market Resolvers',
  description: 'Public sources that settle market outcomes, ranked by track record.',
  path: '/rep',
});

export default function RepPage() {
  return <RepView />;
}
