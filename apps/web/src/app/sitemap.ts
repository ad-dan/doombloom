import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/seo';

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();
  const lastModified = new Date();

  return [
    {
      url: `${siteUrl}/`,
      lastModified,
      changeFrequency: 'daily',
      priority: 1.0,
    },
    {
      url: `${siteUrl}/thesis`,
      lastModified,
      changeFrequency: 'daily',
      priority: 0.96,
    },
    {
      url: `${siteUrl}/doblo`,
      lastModified,
      changeFrequency: 'daily',
      priority: 0.95,
    },
    {
      url: `${siteUrl}/stan`,
      lastModified,
      changeFrequency: 'daily',
      priority: 0.92,
    },
    {
      url: `${siteUrl}/positions`,
      lastModified,
      changeFrequency: 'hourly',
      priority: 0.9,
    },
    {
      url: `${siteUrl}/agents`,
      lastModified,
      changeFrequency: 'hourly',
      priority: 0.7,
    },
    {
      url: `${siteUrl}/rep`,
      lastModified,
      changeFrequency: 'hourly',
      priority: 0.7,
    },
    {
      url: `${siteUrl}/docs`,
      lastModified,
      changeFrequency: 'weekly',
      priority: 0.85,
    },
  ];
}
