import type { Metadata } from 'next';
import { InvestView } from '@/components/InvestView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Thesis',
  description: 'Post a market thesis, review the counter-take, and APE or FADE the crowd.',
  path: '/thesis',
});

export default function ThesisPage() {
  return <InvestView />;
}
