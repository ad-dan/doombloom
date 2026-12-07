import type { Metadata } from 'next';
import { LandingView } from '@/components/LandingView';
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Doblo',
  absoluteTitle: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  path: '/',
});

export default function HomePage() {
  return <LandingView />;
}
