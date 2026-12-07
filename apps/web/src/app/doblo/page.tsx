import type { Metadata } from 'next';
import { DobloView } from '@/components/DobloView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Doblo',
  description:
    'Pick a live market topic, back Doom or Bloom, and execute a single-conviction basket in 1 Phantom click on Solana Devnet.',
  path: '/doblo',
});

export default function DobloPage() {
  return <DobloView />;
}
