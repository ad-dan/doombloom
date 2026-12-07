import type { Metadata } from 'next';
import { InvestView } from '@/components/InvestView';
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Thesis',
  absoluteTitle: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  path: '/',
});

export default function InvestPage() {
  return <InvestView />;
}
