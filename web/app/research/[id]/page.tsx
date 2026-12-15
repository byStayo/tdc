import { ReadingActions } from "@/components/ReaderTools";
import ArticleGuide from "./ArticleGuide";
import StructuredData from "@/components/StructuredData";
import { siteUrl } from "@/lib/site";
import { pageMetadata } from "@/lib/metadata";
import PublicationFooter from "@/components/PublicationFooter";
import { archiveDisplayExcerpt, archiveDisplayTitle } from "@/lib/archive-title";
import type { Metadata } from 'next';
import Link from '@/components/PublicationLink';
import { ArchiveReturn } from "../ArchiveNavigation";
import { notFound } from 'next/navigation';
import { ArrowUpRight, BookOpen, ChevronRight } from 'lucide-react';
import {
  archiveArticle, archiveArticles, archiveDate, archivePath, archiveGroups, originalArticle,
  archiveReadingCopy, localArchiveLink, relatedArchiveArticles, safeArchiveMediaUrl, safeArchiveUrl,
  type ArchiveBlock, type ArchiveInline,
} from '@/lib/archive';
import styles from './article.module.css';
import ArchiveImage from "@/components/ArchiveImage";
import mediaSizes from "@/lib/archive-media-sizes.json";
import PublicationHeader from '@/components/PublicationHeader';

type Props = { params: Promise<{ id: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return archiveArticles().map(({ id }) => ({ id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const article = archiveArticle(id);
  if (!article) notFound();
  const title = archiveDisplayTitle(article);
  const description = `From the archive, ${archiveDate(article.publishedAt)}. ${archiveDisplayExcerpt(article)}`;
  const metadata = pageMetadata(archivePath(originalArticle(article).id), title, description);
  return {
    ...metadata,
    authors: [{ name: article.author }],
    openGraph: {
      ...metadata.openGraph, type: "article", publishedTime: article.publishedAt,
      authors: [article.author],
    },
  };
}

function InlineContent({ nodes }: { nodes: ArchiveInline[] }) {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text': return node.text;
      case 'break': return <br key={index} />;
      case 'strong': return <strong key={index}><InlineContent nodes={node.children} /></strong>;
      case 'em': return <em key={index}><InlineContent nodes={node.children} /></em>;
      case 'code': return <code key={index}><InlineContent nodes={node.children} /></code>;
      case 'link': {
        const href = safeArchiveUrl(node.href);
        const local = href && localArchiveLink(href);
        if (local) return <Link key={index} href={local}><InlineContent nodes={node.children} /></Link>;
        return href
          ? <a key={index} href={href} target="_blank" rel="noopener noreferrer"><InlineContent nodes={node.children} /><span className="sr-only"> (opens in a new tab)</span></a>
          : <span key={index}><InlineContent nodes={node.children} /></span>;
      }
    }
  });
}

function firstFigure(blocks: ArchiveBlock[]): string | undefined {
  for (const block of blocks) {
    if (block.type === "image") return block.src;
    const nested = block.type === "quote" ? block.blocks : block.type === "list" ? block.items.flat() : [];
    const found = firstFigure(nested);
    if (found) return found;
  }
}

function headingText(nodes: ArchiveInline[]): string {
  return nodes.map(node => node.type === "text" ? node.text : node.type === "break" ? " " : headingText(node.children)).join("");
}

function ArticleBlocks({ blocks, eagerImage, main = false }: { blocks: ArchiveBlock[]; eagerImage?: string; main?: boolean }) {
  return blocks.map((block, index) => {
    switch (block.type) {
      case 'paragraph': return <p key={index}><InlineContent nodes={block.children} /></p>;
      case 'heading': {
        const Heading = `h${block.level}` as 'h2' | 'h3' | 'h4';
        return <Heading key={index} id={main ? "section-" + index : undefined} tabIndex={main ? -1 : undefined}><InlineContent nodes={block.children} /></Heading>;
      }
      case 'rule': return <hr key={index} />;
      case 'quote': return <blockquote key={index}><ArticleBlocks blocks={block.blocks} eagerImage={eagerImage} /></blockquote>;
      case 'list': {
        const List = block.ordered ? 'ol' : 'ul';
        return <List key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}><ArticleBlocks blocks={item} eagerImage={eagerImage} /></li>)}</List>;
      }
      case 'image': {
        const src = safeArchiveMediaUrl(block.src);
        const source = safeArchiveUrl(block.sourceUrl);
        if (!src) return null;
        const dimensions = (mediaSizes as Record<string, { width: number; height: number }>)[src];
        return <figure key={index}>
          <ArchiveImage src={src} alt={block.alt || 'Original figure accompanying this article'}
            width={dimensions?.width ?? block.width ?? 740} height={dimensions?.height ?? block.height ?? 520}
            eager={block.src === eagerImage} />
          <figcaption>
            {block.caption.length > 0 && <span><InlineContent nodes={block.caption} /></span>}
            {source && <a href={source} target="_blank" rel="noopener noreferrer" className={styles.imageSource}>Original image source<span className="sr-only"> (opens in a new tab)</span></a>}
            {block.mediaStatus === 'external' && <span className={styles.externalImageNote}>This image remains hosted by the original source.</span>}
          </figcaption>
        </figure>;
      }
    }
  });
}

export default async function ArchiveArticlePage({ params }: Props) {
  const { id } = await params;
  const article = archiveArticle(id);
  if (!article) notFound();
  const related = relatedArchiveArticles(article);
  const { blocks, references } = archiveReadingCopy(article);
  const headings = blocks.flatMap((block, index) => {
    if (block.type !== "heading") return [];
    const label = headingText(block.children).trim();
    return label ? [{ label, index }] : [];
  });

  const image = safeArchiveMediaUrl(firstFigure(article.blocks) ?? "");
  return <div className={styles.page}>
    <StructuredData data={{
      "@type": "Article", headline: archiveDisplayTitle(article),
      mainEntityOfPage: siteUrl + archivePath(originalArticle(article).id),
      datePublished: article.publishedAt,
      author: { "@type": article.author === "The Daily Consensus" ? "Organization" : "Person", name: article.author },
      publisher: { "@type": "Organization", name: "The Daily Consensus", url: siteUrl },
      image: image?.startsWith("/") ? siteUrl + image : siteUrl + "/share/" + originalArticle(article).id,
    }} />
    <a href="#article" className="skip-link">Skip to article</a>
    <PublicationHeader active="archive" />
    <main className={styles.main}>
      <div className={styles.reading}>
      <div className={styles.guide}>
        <div className={styles.actions}><ArchiveReturn className={styles.backLink} /><ReadingActions href={archivePath(originalArticle(article).id)}/></div>
        <ArticleGuide headings={headings}/>
      </div>
      <article id="article" tabIndex={-1} className={styles.article} data-publisher={article.publisher}>
        <div className={styles.readProgress} aria-hidden="true"/>
        <header className={styles.articleHeader}>
          <p className={styles.eyebrow}><BookOpen size={14} aria-hidden="true" /> {article.publisher} archive <span aria-hidden="true">·</span> <time dateTime={article.publishedAt}>{archiveDate(article.publishedAt)}</time></p>
          <h1>{archiveDisplayTitle(article)}</h1>
          <div className={styles.byline}><span>{article.author}</span><span aria-hidden="true">·</span><span>{article.readingMinutes} min read</span></div>
        </header>
        <aside className={styles.archiveNotice} aria-label="Historical article context">
          <p>Prices, views and forecasts are as published. We haven’t checked them against later outcomes.</p>
        </aside>
        {headings.length > 2 && <details className={styles.chapters}>
          <summary>In this article <span>{headings.length} sections</span></summary>
          <nav aria-label="Article sections">
            {headings.map(({label, index}) => <a key={index} href={"#section-" + index}>{label}</a>)}
          </nav>
        </details>}
        <div className={styles.body}><ArticleBlocks blocks={blocks} main
          eagerImage={firstFigure(article.blocks.slice(0, 3))} /></div>
        <a href="#article" className={styles.returnLink}>Back to the headline ↑</a>
        <footer className={styles.articleFooter}>
          {references.length > 0 && <details className={styles.originalTitle}>
            <summary>{references.length === 1 ? "Original photo reference" : "Original source addresses"}</summary>
            <p>These addresses appear in the original article. Some may no longer work.</p>
            <ul className={styles.references}>{references.map(url => <li key={url}>
              <strong>{new URL(url).hostname.replace(/^www\./,"")}</strong>
              <code>{url}</code>
            </li>)}</ul>
          </details>}
          {archiveDisplayTitle(article) !== article.title && <details className={styles.originalTitle}><summary>Original archive title</summary><p>The displayed headline omits a leading sentence fragment from the recovered title. Original title: {article.title}</p></details>}
          <p>Originally published on {article.publisher}. Article text, attribution, and original figures have been preserved with their source links; subscription widgets have been removed.</p>
          {safeArchiveUrl(article.sourceUrl) && <a href={safeArchiveUrl(article.sourceUrl)} target="_blank" rel="noopener noreferrer">View original publication <ArrowUpRight size={15} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a>}
        </footer>
      </article>
      </div>
      <section className={styles.related} aria-labelledby="more-archive">
        <div className={styles.relatedHeading}><h2 id="more-archive" tabIndex={-1}>More from the archive</h2><Link href="/research">All {archiveGroups.length} articles <ChevronRight size={15} aria-hidden="true" /></Link></div>
        <div className={styles.relatedGrid}>{related.map((item) => <Link prefetchOnIntent href={archivePath(item.id)} key={item.id} className={styles.relatedCard}>
          <time dateTime={item.publishedAt}>{archiveDate(item.publishedAt)}</time>
          <h3>{archiveDisplayTitle(item)}</h3>
          <span>Read archived article <ChevronRight size={15} aria-hidden="true" /></span>
        </Link>)}</div>
      </section>
    </main>
    <PublicationFooter />
  </div>;
}
