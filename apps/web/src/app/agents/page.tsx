import type { Metadata } from 'next';
import { AgentsView } from '@/components/AgentsView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Agent Brain',
  description:
    'Inspect live telemetry across Bloomer (scout), Doomer (critic), Zoomer (trader), and Boomer (warden) on Ethereum Sepolia.',
  path: '/agents',
});

export default function AgentsPage() {
  return <AgentsView />;
}
