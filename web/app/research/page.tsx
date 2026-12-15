import { pageMetadata } from "@/lib/metadata";
import PublicationFooter from "@/components/PublicationFooter";
import { archiveDisplayExcerpt, archiveDisplayTitle } from "@/lib/archive-title";
import { BookOpen } from 'lucide-react';
import { archiveGroups, archiveDate, archivePath } from '@/lib/archive';
import styles from './archive.module.css';
import ArchiveFilter from "./ArchiveFilter";
import PublicationHeader from '@/components/PublicationHeader';

export const metadata = pageMetadata("/research", "Market Research Archive · 2023 & 2025",
  "Explore Daily Consensus articles from 2023 and 2025 with publication dates, authors, charts and links to the original sources.");

export default async function ResearchArchivePage({ searchParams }: {
  searchParams: Promise<{q?:string|string[]}>;
}) {
  const {q} = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q) ?? "";
  return <div className={styles.page}>
    <a href="#archive" className="skip-link">Skip to research archive</a>
    <PublicationHeader active="archive" />
    <main id="archive" className={styles.main} tabIndex={-1}>
      <div className={styles.intro}>
        <p className={styles.eyebrow}><BookOpen size={15} aria-hidden="true" /> Historical research</p>
        <h1>Research archive</h1>
        <p className={styles.description}>{archiveGroups.length} articles from WordPress and Substack.</p>
        <p className={styles.context}>Prices and forecasts reflect the original publication dates.</p>
      </div>
      <ArchiveFilter initialQuery={query} articles={archiveGroups.map(([article, ...copies]) => ({
        copies: copies.map(copy => ({ href: archivePath(copy.id), time: copy.publishedAt })),
        href: archivePath(article.id), title: archiveDisplayTitle(article), excerpt: archiveDisplayExcerpt(article),
        date: archiveDate(article.publishedAt), publishedAt: article.publishedAt,
        author: article.author, minutes: article.readingMinutes, publisher: article.publisher,
      }))}/>
    </main>
    <PublicationFooter />
  </div>;
}
