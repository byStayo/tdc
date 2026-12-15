"use client";

import Link from "@/components/PublicationLink";
import ReaderInput from "@/components/ReaderInput";
import ReaderChoice from "@/components/ReaderChoice";
import { useArchiveNavigation } from "./ArchiveNavigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlignLeft, ArrowRight, List, Search } from "lucide-react";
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
  const {remember,compact,setCompact} = useArchiveNavigation();
  const entries = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLElement|null>(null);
  function changeLayout(value:boolean) {
    if (value===compact) return;
    const list = entries.current;
    if (list && list.getBoundingClientRect().top<0) {
      anchor.current = Array.from(list.querySelectorAll("article")).find(item=>item.getBoundingClientRect().bottom>95) ?? null;
    }
    setCompact(value);
  }
  useLayoutEffect(()=>{
    anchor.current?.scrollIntoView({block:"start"});
    anchor.current=null;
  },[compact]);
  const [query, updateQuery] = useState(initialQuery);
  useEffect(() => {
    const restore = () => updateQuery(new URLSearchParams(window.location.search).get("q") ?? "");
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [initialQuery]);
  function setQuery(value: string) {
    // The desktop search stays in view even dozens of stories down.
    // A new filter should show the first match, not the bottom of the list.
    if (entries.current && entries.current.getBoundingClientRect().top<0 && window.innerWidth>=900) {
      entries.current.scrollIntoView({block:"start"});
    }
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

  return <div className={styles.library} data-compact={compact}>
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
    <div className={styles.density} role="group" aria-label="Archive view">
      <ReaderChoice aria-pressed={!compact} onClick={()=>changeLayout(false)}><AlignLeft size={16} aria-hidden="true"/>Summaries</ReaderChoice>
      <ReaderChoice aria-pressed={compact} onClick={()=>changeLayout(true)}><List size={16} aria-hidden="true"/>Headlines</ReaderChoice>
    </div>
    {groups.length > 1 && <nav className={styles.yearNav} aria-label="Browse archive by year">
      {groups.map(({ year, entries }) => <a key={year} href={`#year-${year}`}>{year}<span>{label(entries.length)}</span></a>)}
    </nav>}
    </aside>
    <div ref={entries} className={styles.entries} id="archive-results">
    {groups.map(({ year, entries }) => <section key={year} id={`year-${year}`} className={styles.yearSection} aria-labelledby={`heading-${year}`}>
      <div className={styles.yearHeading}><h2 id={`heading-${year}`}>{year}</h2><span>{label(entries.length)}</span></div>
      {entries.map(article => <article key={article.href} id={anchorFor(article.href)} className={styles.article}>
        <div className={styles.meta}>
          <time dateTime={article.publishedAt}>{article.date}</time>
          <span><b data-publisher={article.publisher}>{article.publisher}</b> · {article.minutes} min read</span>
        </div>
        <div className={styles.articleInfo}>
          <Link prefetchOnIntent href={article.href} className={styles.articleLink}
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
