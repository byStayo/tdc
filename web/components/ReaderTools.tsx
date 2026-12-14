"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "./PublicationLink";
import { usePathname } from "next/navigation";
import { flushSync } from "react-dom";
import { ArrowUpRight, Bookmark, Check, Link2, Search, X } from "lucide-react";
import { deskUrl } from "@/lib/desk";
import { INSTRUMENT_REPORTS } from "@/lib/instrument-reports";
import { isPublicSymbol } from "@/lib/public-normalization";
import s from "./ReaderTools.module.css";

type Page = { href: string; title: string; note: string };
type Panel = "search" | "saved";
const key = "tdc-reading-list-v1";
const pages: Page[] = [
  { href: "/research-desk", title: "Market brief", note: "Research Desk · Treasury yields" },
  ...INSTRUMENT_REPORTS.map(f => ({href: deskUrl("reports", f.symbol), title: f.symbol + " · " + f.name, note: "ETF report"})),
  { href: "/", title: "Today", note: "Market moves and outlook" },
  { href: "/?view=signals", title: "Signals", note: "Votes, data and sources" },
  { href: "/?view=history", title: "History", note: "Past editions and results" },
  { href: "/research", title: "Article archive", note: "Search all stories" },
  { href: deskUrl("watchlist"), title: "Watchlist", note: "Your tickers on this device" },
  { href: deskUrl("market"), title: "Charts and technicals", note: "Market tools" },
  { href: deskUrl("positioning"), title: "Futures positioning", note: "CFTC · dealers and funds" },
  { href: deskUrl("news"), title: "News and filings", note: "Company announcements" },
  { href: deskUrl("news")+"&panel=filings", title: "SEC filings", note: "Company disclosures and financial statements" },
  { href: deskUrl("sources"), title: "Research sources", note: "Data providers and publication times" },
  { href: "/research/connections.html", title: "All sources", note: "Signal groups and data connections" },
  { href: "/community", title: "Community", note: "Market conversation" },
  { href: "/roadmap", title: "Research roadmap", note: "Forecast progress and testing" },
  { href: "/methodology", title: "How it works", note: "Methodology and sources" },
];
const Reader = createContext<{
  open: (panel: Panel) => void; saved: string[]; toggle: (url: string) => void; ready: boolean;
}>({ open: () => {}, saved: [], toggle: () => {}, ready: false });
export const useReader = () => useContext(Reader);

function readSaved() {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(raw) ? [...new Set(raw.filter((url):url is string => typeof url === "string"))] : [];
  } catch { return []; }
}

export function ReaderProvider({ articles, children }: { articles: [string,string,string][]; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [panel, setPanel] = useState<Panel>("search");
  const [query, setQuery] = useState("");
  const [temporary, setTemporary] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const path = usePathname();
  useEffect(() => { dialog.current?.close(); }, [path]);
  useEffect(() => {
    // On iOS the keyboard reduces the visual viewport without changing 100dvh.
    const viewport = window.visualViewport;
    const sheet = dialog.current;
    if (!viewport || !sheet) return;
    const resize = () => {
      if (viewport.scale > 1.01) return;
      const typing = window.innerHeight - viewport.height > 120 &&
        document.activeElement?.matches("input, textarea, [contenteditable=true]");
      document.documentElement.toggleAttribute("data-keyboard", !!typing);
      if (sheet.open) {
        sheet.style.setProperty("--reader-height", viewport.height + "px");
        sheet.style.setProperty("--reader-offset", viewport.offsetTop + "px");
      }
    };
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    sheet.addEventListener("toggle", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      sheet.removeEventListener("toggle", resize);
      document.documentElement.removeAttribute("data-keyboard");
    };
  }, []);
  function open(which:Panel) {
    flushSync(() => {setQuery(""); setPanel(which);});
    dialog.current?.showModal();
    // Keep the input mounted for mobile browsers that require focus during the tap.
    if (which === "search") {
      input.current?.focus();
    } else dialog.current?.querySelector("button")?.focus();
  }
  useEffect(() => {
    setSaved(readSaved()); setReady(true);
    function shortcut(e: KeyboardEvent) {
      const el = e.target as HTMLElement;
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey ||
          (document.querySelector("dialog[open], [role=dialog][aria-modal=true]"))) return;
      if ((e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey)) ||
          (e.key === "/" && !e.ctrlKey && !e.metaKey && !el.isContentEditable && !el.matches("input,textarea,select"))) {
        e.preventDefault(); open("search");
      }
    }
    function sync(e: StorageEvent) { if (e.key === key || e.key === null) setSaved(readSaved()); }
    window.addEventListener("keydown", shortcut); window.addEventListener("storage", sync);
    return () => { window.removeEventListener("keydown", shortcut); window.removeEventListener("storage", sync); };
  }, []);
  const index = [...pages, ...articles.map(([href,title,note]) => ({href,title,note}))];
  function toggle(url: string) {
    const next = saved.includes(url) ? saved.filter(item=>item!==url) : [url,...saved];
    setSaved(next);
    try { localStorage.setItem(key, JSON.stringify(next)); setTemporary(false); }
    catch { setTemporary(true); }
  }
  const needle = query.trim().replace(/^\$/, "").toLowerCase();
  const symbol = needle.toUpperCase();
  const searching = panel === "search";
  const found = ready ? searchable(needle) : [];
  function searchable(term:string) {
    if (!searching) return saved.flatMap(url => index.filter(x => x.href === url));
    if (!term) return pages.slice(0,6);
    const terms = term.split(/\s+/);
    const results=index.filter(p=>terms.every(t=>(p.title+" "+p.note).toLowerCase().includes(t)));
    const explicit = query.trim().startsWith("$");
    if (isPublicSymbol(symbol) && !INSTRUMENT_REPORTS.some(f=>f.symbol===symbol) &&
      (explicit || (!results.length && (symbol.length <= 5 || query.trim() === symbol))))
      results.push({ title: "Look up " + symbol, href: deskUrl("market", symbol), note: "Check chart availability" });
    return results;
  }
  return <Reader.Provider value={{open, saved, toggle, ready}}>
    {children}
    <dialog className={s.sheet} ref={dialog} aria-labelledby="reader-heading"
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}
      onKeyDown={e=>{
        if (e.key==="Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          dialog.current?.close();
          return;
        }
        if (!searching || !["ArrowDown","ArrowUp"].includes(e.key)) return;
        const links=Array.from(e.currentTarget.querySelectorAll<HTMLAnchorElement>("a"));
        const i=links.indexOf(document.activeElement as HTMLAnchorElement);
        e.preventDefault();
        if (i===0 && e.key==="ArrowUp") input.current?.focus();
        else links[e.key==="ArrowUp" ? (i<0?links.length-1:i-1) : (i+1)%links.length]?.focus();
      }}>
      <div className={s.content}>
        <div className={s.title}><h2 id="reader-heading">{searching ? "Search" : "Saved"}</h2>
          <button onClick={()=>dialog.current?.close()} aria-label="Close"><X size={20}/></button>
        </div>
        <div className={s.field} hidden={!searching}><Search size={19}/>
          <input type="search" placeholder="Ticker, topic or page" aria-label="Search the site" ref={input} value={query}
            autoComplete="off" autoCorrect="off" autoCapitalize="none" enterKeyHint="go" spellCheck="false" onChange={e=>setQuery(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)dialog.current?.querySelector("a")?.click()}}/>
        </div>
        <div className={s.list} key={panel+query}>
          <p role="status">{searching ? !needle ? "Market brief and ETF reports" : found.length ? found.length+" "+(found.length===1?"result":"results") : "No results. Try a ticker like QQQ or a topic like inflation."
            : !found.length ? "Use the bookmark on an article or report to save it here." : temporary ? "Storage is unavailable. Saved for this visit." : "Saved on this device. Report links open the latest version."}</p>
          {found.map(item=><div key={item.href} className={s.result}>
            <Link prefetch={false} href={item.href} onClick={()=>dialog.current?.close()}>
              <span>{item.title}<small>{item.note}</small></span>{searching&&<ArrowUpRight size={16} aria-hidden="true"/>}
            </Link>
            {!searching && <button aria-label={"Remove "+item.title+" from saved"} onClick={()=>toggle(item.href)}><X size={17}/></button>}
          </div>)}
          {searching&&needle&&!query.trim().startsWith("$") && <Link className={s.browse}
            href={"/research?" + new URLSearchParams({q:query.trim()})} onClick={()=>dialog.current?.close()}>Search article summaries →</Link>}
          {!searching&&!found.length && <Link className={s.browse} href="/research" onClick={()=>dialog.current?.close()}>Browse the archive →</Link>}
          {!searching && <Link className={s.browse} href={deskUrl("watchlist")} onClick={()=>dialog.current?.close()}>My watchlist →</Link>}
        </div>
      </div>
    </dialog>
    {temporary && <span className="sr-only" role="status">Device storage unavailable. Saved for this visit.</span>}
  </Reader.Provider>;
}

export function ReadingActions({href}: {href:string}) {
  const {ready,saved,toggle}=useReader();
  const [result,setResult]=useState<"copied"|"manual"|null>(null);
  const selected=saved.includes(href);
  useEffect(()=>{setResult(null)},[href]);
  useEffect(()=>{
    if(result!=="copied")return;
    const timer=setTimeout(()=>setResult(null),2200);return ()=>clearTimeout(timer);
  },[result]);
  const url="https://thedailyconsensus.com"+href;
  return <div className={s.actions}>
    <button type="button" aria-label={selected?"Remove from saved":"Save for later"} aria-pressed={selected} disabled={!ready}
      onClick={()=>toggle(href)} title={selected?"Remove from saved":"Save for later"}>
      <Bookmark size={18} fill={selected?"currentColor":"none"}/><span>{selected?"Saved":"Save"}</span>
    </button>
    <button type="button" disabled={!ready} title="Copy link" aria-label={result==="copied"?"Link copied":"Copy link"} onClick={async()=>{
      try {await navigator.clipboard.writeText(url);setResult("copied");} catch {setResult("manual");}
    }}>{result==="copied"?<Check size={18}/>:<Link2 size={18}/>}<span>{result==="copied"?"Copied":"Copy link"}</span></button>
    <span role="status" className="sr-only">{result==="copied"?"Link copied":""}</span>
    {result==="manual" && <input aria-label="Copy this link" value={url} readOnly autoFocus onFocus={e=>e.currentTarget.select()} onBlur={()=>setResult(null)}/>}
  </div>;
}
