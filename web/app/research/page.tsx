import { pageMetadata } from "@/lib/metadata";
import PublicationFooter from "@/components/PublicationFooter";
import { archiveDisplayTitle } from "@/lib/archive-title";
import { BookOpen } from 'lucide-react';
import { archiveGroups, archiveDate, archivePath } from '@/lib/archive';
import styles from './archive.module.css';
import ArchiveFilter from "./ArchiveFilter";
import PublicationHeader from '@/components/PublicationHeader';

export const metadata = pageMetadata("/research", "Market Research Archive · 2023 & 2025",
  "Explore Daily Consensus articles from 2023 and 2025 with publication dates, authors, charts and links to the original sources.");

export default function ResearchArchivePage() {

  return <div className={styles.page}>
    <a href="#archive" className="skip-link">Skip to research archive</a>
    <PublicationHeader active="archive" />
    <main id="archive" className={styles.main}>
      <div className={styles.intro}>
        <p className={styles.eyebrow}><BookOpen size={15} aria-hidden="true" /> Historical research</p>
        <h1>Research archive.</h1>
        <p className={styles.description}>{archiveGroups.length} articles from WordPress and Substack, with original charts and attribution.</p>
        <p className={styles.context}>These articles reflect their original publication dates. Prices and forecasts have not been updated or checked against later outcomes.</p>
      </div>
      <ArchiveFilter articles={archiveGroups.map(([article, ...copies]) => ({
        copies: copies.map(copy => ({ href: archivePath(copy.id), time: copy.publishedAt })),
        href: archivePath(article.id), title: archiveDisplayTitle(article), excerpt: article.excerpt,
        date: archiveDate(article.publishedAt), publishedAt: article.publishedAt,
        author: article.author, minutes: article.readingMinutes, publisher: article.publisher,
      }))}/>
    </main>
    <PublicationFooter />
  </div>;
}
