import type { Metadata } from 'next';
import { RepView } from '@/components/RepView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Trusted Resolvers',
  description: 'Market resolvers ranked by reliability score.',
  path: '/rep',
});

export default function RepPage() {
  return <RepView />;
}
