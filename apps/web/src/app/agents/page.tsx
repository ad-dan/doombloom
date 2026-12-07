import type { Metadata } from 'next';
import { AgentsView } from '@/components/AgentsView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Agent Activity',
  description: 'Live agent logs and execution activity on Doblo.',
  path: '/agents',
});

export default function AgentsPage() {
  return <AgentsView />;
}
