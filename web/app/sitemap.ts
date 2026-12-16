import type { MetadataRoute } from 'next';
import { archiveGroups, archivePath } from '@/lib/archive';
import { INSTRUMENT_REPORTS } from '@/lib/instrument-reports';
import { deskUrl } from '@/lib/desk';
import { siteUrl } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: siteUrl, changeFrequency: 'daily', priority: 1 },
    { url: `${siteUrl}/research-desk`, changeFrequency: 'daily', priority: 0.8 },
    ...INSTRUMENT_REPORTS.map(({ symbol }) => ({ url: siteUrl + deskUrl('reports', symbol) })),
    { url: `${siteUrl}/community`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${siteUrl}/roadmap`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${siteUrl}/research/connections.html`, changeFrequency: 'daily', priority: 0.5 },
    { url: `${siteUrl}/methodology`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${siteUrl}/research`, changeFrequency: 'weekly', priority: 0.7 },
    ...archiveGroups.map(([article]) => ({ url: `${siteUrl}${archivePath(article.id)}`, changeFrequency: 'yearly' as const, priority: 0.5 })),
  ];
}
