"use client";

import Link from "@/components/PublicationLink";
import ReaderInput from "@/components/ReaderInput";
import { useRememberArticle } from "./ArchiveNavigation";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import styles from "./archive.module.css";

type Entry = {
  href: string; title: string; excerpt: string; date: string; publishedAt: string;
  copies: { href: string; time: string }[];
  author: string; minutes: number; publisher: string;
};

function anchorFor(href: string) {
  return "story-" + href.split("/").pop();
}

export default function ArchiveFilter({ articles, initialQuery }: { articles: Entry[]; initialQuery: string }) {
  const field = useRef<HTMLInputElement>(null);
  const remember = useRememberArticle();
  const [query, updateQuery] = useState(initialQuery);
  useEffect(() => {
    const restore = () => updateQuery(new URLSearchParams(window.location.search).get("q") ?? "");
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [initialQuery]);
  function setQuery(value: string) {
    updateQuery(value);
    const url = new URL(window.location.href);
    url.hash = "";
    if (value) url.searchParams.set("q", value);
    else url.searchParams.delete("q");
    window.history.replaceState(null, "", url);
  }
  const needle = query.trim().toLowerCase();
  const words = needle.split(/\s+/);
  const matches = articles.filter(item => {
    const text = [item.title, item.excerpt, item.author, item.publisher, item.date].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  });
  const groups = [...new Set(matches.map(item => item.publishedAt.slice(0, 4)))].map(year => ({
    year, entries: matches.filter(item => item.publishedAt.startsWith(year)),
  }));
  const label = (n: number) => n === 1 ? "1 article" : n + " articles";

  return <div className={styles.library}>
    <aside className={styles.finder} aria-label="Archive controls">
    <form className={styles.tools} action="/research" role="search" onSubmit={event=>{
      event.preventDefault();
      if (matches.length) {
        field.current?.blur();
        document.getElementById("archive-results")?.scrollIntoView({block:"start"});
      }
    }}>
      <label className={styles.filter}>
        <Search size={18} aria-hidden="true" />
        <ReaderInput inputRef={field} type="search" aria-label="Search the archive" value={query} name="q"
          enterKeyHint="search" autoCapitalize="none" autoCorrect="off" autoComplete="off"
          onValue={setQuery} placeholder="Search titles, topics or authors" />
      </label>
      {needle && <button type="button" className={styles.clear} onClick={() => { setQuery(""); field.current?.focus(); }}>Clear search</button>}
      <span role="status">{needle && (matches.length ? label(matches.length) : "No matches. Try another word or clear the search.")}</span>
    </form>
    {groups.length > 1 && <nav className={styles.yearNav} aria-label="Browse archive by year">
      {groups.map(({ year, entries }) => <a key={year} href={`#year-${year}`}>{year}<span>{label(entries.length)}</span></a>)}
    </nav>}
    </aside>
    <div className={styles.entries} id="archive-results">
    {groups.map(({ year, entries }) => <section key={year} id={`year-${year}`} className={styles.yearSection} aria-labelledby={`heading-${year}`}>
      <div className={styles.yearHeading}><h2 id={`heading-${year}`}>{year}</h2><span>{label(entries.length)}</span></div>
      {entries.map(article => <article key={article.href} id={anchorFor(article.href)} className={styles.article}>
        <div className={styles.meta}>
          <time dateTime={article.publishedAt}>{article.date}</time>
          <span>{article.publisher} · {article.minutes} min read</span>
        </div>
        <div className={styles.articleInfo}>
          <Link href={article.href} className={styles.articleLink}
            onNavigate={() => remember({article:article.href, anchor:anchorFor(article.href), query})}>
            <h3>{article.title}</h3><ArrowRight size={18} aria-hidden="true" />
          </Link>
          <p>{article.excerpt}</p><span className={styles.author}>{article.author}</span>
          {article.copies.length > 0 && <details className={styles.copies}>
            <summary>Other saved copies ({article.copies.length})</summary>
            {article.copies.map(copy => <Link href={copy.href} key={copy.href}
              onNavigate={() => remember({article:copy.href, anchor:anchorFor(article.href), query})}>
              <time dateTime={copy.time}>{copy.time.slice(0, 10)} · {copy.time.slice(11, 16)} UTC</time>
            </Link>)}
          </details>}
        </div>
      </article>)}
    </section>)}
    </div>
  </div>;
}
