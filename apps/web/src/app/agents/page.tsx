import type { Metadata } from 'next';
import { AgentsView } from '@/components/AgentsView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Live Activity',
  description: 'Live market matching, bets, and settlement updates on Doblo.',
  path: '/agents',
});

export default function AgentsPage() {
  return <AgentsView />;
}
