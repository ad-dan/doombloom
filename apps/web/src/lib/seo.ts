import type { Metadata } from 'next';

const DEFAULT_SITE_URL = 'https://doomorbloom.vercel.app';

export const SITE_NAME = 'DoomOrBloom';
export const SITE_TAGLINE = 'Conviction Markets on Sepolia';
export const DEFAULT_TITLE = `${SITE_NAME} | ${SITE_TAGLINE}`;
export const DEFAULT_DESCRIPTION =
  'Pick any topic, back Doom or Bloom, and let four autonomous agents scan Polymarket odds, swap via Uniswap, and execute inside Bloxchain on-chain guardrails.';

export const DEFAULT_OG_IMAGE = {
  url: '/og-image.png',
  width: 1200,
  height: 630,
  type: 'image/png',
  alt: 'DoomOrBloom — Pick a topic and bet Doom or Bloom with four autonomous agents scanning Polymarket odds, swapping via Uniswap, and executing inside Bloxchain on-chain guardrails on Sepolia.',
};

export const SITE_KEYWORDS = [
  'DoomOrBloom',
  'conviction markets',
  'prediction markets',
  'Polymarket',
  'Uniswap Trading API',
  'Bloxchain',
  'ENSv2',
  'ERC-8004',
  'x402',
  'autonomous agents',
  'Ethereum Sepolia',
];

export function getSiteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const raw = explicit || (vercelProd ? `https://${vercelProd}` : DEFAULT_SITE_URL);
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return withProtocol.replace(/\/+$/, '');
}

export function buildPageMetadata(options: {
  title: string;
  absoluteTitle?: string;
  description: string;
  path: string;
}): Metadata {
  const socialTitle = options.absoluteTitle ?? `${options.title} | ${SITE_NAME}`;

  return {
    title: options.absoluteTitle ? { absolute: options.absoluteTitle } : options.title,
    description: options.description,
    alternates: {
      canonical: options.path,
    },
    openGraph: {
      type: 'website',
      locale: 'en_US',
      siteName: SITE_NAME,
      title: socialTitle,
      description: options.description,
      url: options.path,
      images: [DEFAULT_OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description: options.description,
      images: [DEFAULT_OG_IMAGE],
    },
  };
}
