import type { Metadata } from 'next';
import { DobloView } from '@/components/DobloView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Doblo',
  description: 'Pick a topic and bet Doom or Bloom.',
  path: '/doblo',
});

export default function DobloPage() {
  return <DobloView />;
}
