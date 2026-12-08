import type { Metadata } from 'next';
import { InvestView } from '@/components/InvestView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Thesis',
  description: 'Post a take in plain English, see the other side, and APE or FADE in one click.',
  path: '/thesis',
});

export default function ThesisPage() {
  return <InvestView />;
}
