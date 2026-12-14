"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import styles from "./archive.module.css";

type Entry = {
  href: string; title: string; excerpt: string; date: string; publishedAt: string;
  copies: { href: string; time: string }[];
  author: string; minutes: number; publisher: string;
};

export default function ArchiveFilter({ articles }: { articles: Entry[] }) {
  const field = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [query, updateQuery] = useState("");
  useEffect(() => {
    const restore = () => updateQuery(new URLSearchParams(window.location.search).get("q") ?? "");
    restore();
    setReady(true);
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  function setQuery(value: string) {
    updateQuery(value);
    const url = new URL(window.location.href);
    url.hash = "";
    if (value) url.searchParams.set("q", value);
    else url.searchParams.delete("q");
    window.history.replaceState(null, "", url);
  }
  const needle = query.trim().toLowerCase();
  const matches = articles.filter(item =>
    [item.title, item.excerpt, item.author, item.publisher, item.date].some(text => text.toLowerCase().includes(needle)));
  const groups = [...new Set(matches.map(item => item.publishedAt.slice(0, 4)))].map(year => ({
    year, entries: matches.filter(item => item.publishedAt.startsWith(year)),
  }));
  const label = (n: number) => n === 1 ? "1 article" : n + " articles";

  return <div className={styles.library}>
    <aside className={styles.finder} aria-label="Archive controls">
    <div className={styles.tools}>
      <label className={styles.filter} style={{ visibility: ready ? "visible" : "hidden" }}>
        <Search size={18} aria-hidden="true" />
        <input ref={field} type="search" aria-label="Search the archive" value={query}
          onChange={event => setQuery(event.target.value)} placeholder="Search titles, topics or authors" />
      </label>
      {needle && <button className={styles.clear} onClick={() => { setQuery(""); field.current?.focus(); }}>Clear search</button>}
      <span role="status">{needle && (matches.length ? label(matches.length) : "No matches. Try another word or clear the search.")}</span>
    </div>
    {!!groups.length && <nav className={styles.yearNav} aria-label="Browse archive by year">
      {groups.map(({ year, entries }) => <a key={year} href={`#year-${year}`}>{year}<span>{label(entries.length)}</span></a>)}
    </nav>}
    </aside>
    <div className={styles.entries}>
    {groups.map(({ year, entries }) => <section key={year} id={`year-${year}`} className={styles.yearSection} aria-labelledby={`heading-${year}`}>
      <div className={styles.yearHeading}><h2 id={`heading-${year}`}>{year}</h2><span>{label(entries.length)}</span></div>
      {entries.map(article => <article key={article.href} className={styles.article}>
        <div className={styles.meta}>
          <time dateTime={article.publishedAt}>{article.date}</time>
          <span>{article.publisher} · {article.minutes} min read</span>
        </div>
        <div className={styles.articleInfo}>
          <Link prefetch={false} href={article.href} className={styles.articleLink}>
            <h3>{article.title}</h3><ArrowRight size={18} aria-hidden="true" />
          </Link>
          <p>{article.excerpt}</p><span className={styles.author}>{article.author}</span>
          {article.copies.length > 0 && <details className={styles.copies}>
            <summary>Other saved copies ({article.copies.length})</summary>
            {article.copies.map(copy => <Link prefetch={false} href={copy.href} key={copy.href}>
              <time dateTime={copy.time}>{copy.time.slice(0, 10)} · {copy.time.slice(11, 16)} UTC</time>
            </Link>)}
          </details>}
        </div>
      </article>)}
    </section>)}
    </div>
  </div>;
}
