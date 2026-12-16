"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "./PublicationLink";
import MarketMark from "./MarketMark";
import { usePathname } from "next/navigation";
import { flushSync } from "react-dom";
import { ArrowUpRight, Bookmark, Check, Link2, Search, X } from "lucide-react";
import { deskUrl } from "@/lib/desk";
import { readerIndex, searchReader, type ArticleLink } from "@/lib/reader-search";
import s from "./ReaderTools.module.css";
import results from "./ReaderResults.module.css";
type Panel = "search" | "saved";
const key = "tdc-reading-list-v1";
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

export function ReaderProvider({ articles, children }: { articles: ArticleLink[]; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [panel, setPanel] = useState<Panel>("search");
  const [query, setQuery] = useState("");
  const [opened,setOpened] = useState(false);
  const [active,setActive] = useState(-1);
  const [removed,setRemoved] = useState<{url:string; title:string; position:number}|null>(null);
  const undo = useRef<HTMLButtonElement>(null);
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
  const open = useCallback((which:Panel) => {
    flushSync(() => {
      setQuery(""); setActive(-1); setPanel(which); setRemoved(null); setOpened(true);
    });
    dialog.current?.showModal();
    // Keep the input mounted for mobile browsers that require focus during the tap.
    if (which === "search") {
      input.current?.focus();
    } else dialog.current?.querySelector("button")?.focus();
  }, []);
  useEffect(() => {
    setSaved(readSaved()); setReady(true);
    function shortcut(e: KeyboardEvent) {
      const el = e.target as HTMLElement;
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey ||
          (document.querySelector("dialog[open], [role=dialog][aria-modal=true]"))) return;
      // WebKit can send the next key to Search briefly after Escape closes it.
      const editing = !el.closest("dialog:not([open])") &&
        (el.isContentEditable || el.matches("input,textarea,select"));
      if ((e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey)) ||
          (e.key === "/" && !e.ctrlKey && !e.metaKey && !editing)) {
        e.preventDefault(); open("search");
      }
    }
    function sync(e: StorageEvent) { if (e.key === key || e.key === null) setSaved(readSaved()); }
    window.addEventListener("keydown", shortcut); window.addEventListener("storage", sync);
    return () => { window.removeEventListener("keydown", shortcut); window.removeEventListener("storage", sync); };
  }, [open]);
  const index = useMemo(() => opened ? readerIndex(articles) : [], [articles, opened]);
  const writeSaved = useCallback((next: string[]) => {
    setSaved(next);
    try { localStorage.setItem(key, JSON.stringify(next)); setTemporary(false); }
    catch { setTemporary(true); }
  }, []);
  const toggle = useCallback((url: string) => {
    writeSaved(saved.includes(url) ? saved.filter(item=>item!==url) : [url,...saved]);
  }, [saved, writeSaved]);
  // Typing and arrow-key navigation are local to the sheet. Do not redraw
  // header links and save controls with every keystroke.
  const reader = useMemo(() => ({open, saved, toggle, ready}), [open, saved, toggle, ready]);
  function remove(url: string, title: string) {
    const position = saved.indexOf(url);
    if (position < 0) return;
    setRemoved({url, title, position});
    toggle(url);
    requestAnimationFrame(()=>undo.current?.focus());
  }
  function restore() {
    if (!removed) return;
    const next = saved.slice();
    if (!next.includes(removed.url)) {
      next.splice(removed.position,0,removed.url);
      writeSaved(next);
    }
    setRemoved(null);
    requestAnimationFrame(()=>{
      const links = dialog.current?.querySelectorAll("a");
      Array.from(links ?? []).find(a=>a.getAttribute("href")===removed.url)?.focus();
    });
  }
  const needle = query.trim().replace(/^\$/, "");
  const searching = panel === "search";
  const found = useMemo(() => !opened ? [] : searching ? searchReader(query,index) :
    saved.flatMap(url => index.filter(x => x.href === url)), [opened, searching, query, index, saved]);
  const browseArchive = searching && !!needle && !query.trim().startsWith("$");
  const resultId = (i:number) => "reader-result-" + i;
  const resultProps = (i:number) => ({
    id: resultId(i),
    "data-selected": searching && active === i ? "true" : undefined,
  });
  return <Reader.Provider value={reader}>
    {children}
    <dialog className={s.sheet} ref={dialog} aria-labelledby="reader-heading"
      onClose={e=>{if(!e.currentTarget.open)setOpened(false)}}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}
      onKeyDown={e=>{
        if (e.key==="Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          dialog.current?.close();
          return;
        }
        if (!searching || e.nativeEvent.isComposing || !["ArrowDown","ArrowUp"].includes(e.key)) return;
        const links=Array.from(e.currentTarget.querySelectorAll<HTMLAnchorElement>("a"));
        if (!links.length) return;
        const i=links.indexOf(document.activeElement as HTMLAnchorElement);
        e.preventDefault();
        if (e.target === input.current) {
          const next = e.key === "ArrowUp" ? (active<=0 ? links.length-1 : active-1) : (active+1)%links.length;
          setActive(next);
          links[next].scrollIntoView({block:"nearest"});
          return;
        }
        if (i===0 && e.key==="ArrowUp") input.current?.focus();
        else links[e.key==="ArrowUp" ? (i<0?links.length-1:i-1) : (i+1)%links.length]?.focus();
      }}>
      <div className={s.content}>
        <div className={s.title}><h2 id="reader-heading">{searching ? "Search" : "Saved"}</h2>
          <button onClick={()=>dialog.current?.close()} aria-label="Close"><X size={20}/></button>
        </div>
        <div className={s.field} hidden={!searching}><Search size={19}/>
          <input type="search" placeholder="Ticker, topic or page" aria-label="Search the site" ref={input} value={query}
            aria-controls="reader-results" aria-activedescendant={active>=0 ? resultId(active) : undefined}
            autoComplete="off" autoCorrect="off" autoCapitalize="none" enterKeyHint="go" spellCheck="false"
            onChange={e=>{setQuery(e.target.value);setActive(-1)}} onBlur={()=>setActive(-1)}
            onKeyDown={e=>{
              if(e.key!=="Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              dialog.current?.querySelectorAll("a")[Math.max(0,active)]?.click();
            }}/>
        </div>
        {opened && !searching && removed && <div className={results.undo}>
          <span role="status">{removed.title} removed</span>
          <button ref={undo} type="button" onClick={restore}>Undo</button>
        </div>}
        <div id="reader-results" className={s.list+" "+results.list} key={panel+query} role="group"
          aria-label={searching?"Search results":"Saved items"}>
          <p role="status">{searching ? !needle ? "Market brief and ETF reports" : found.length ? found.length+" "+(found.length===1?"result":"results") : "No results. Try a ticker like QQQ or a topic like inflation."
            : !found.length ? "Use the bookmark on an article or report to save it here." : temporary ? "Storage is unavailable. Saved for this visit." : "Saved on this device. Report links open the latest version."}</p>
          {found.map((item,i)=><div key={item.href} className={s.result}>
            <Link {...resultProps(i)} href={item.href} onClick={()=>dialog.current?.close()}>
              {item.market && <MarketMark symbol={item.market}/>}
              <span>{item.title}<small>{item.note}</small></span>{searching&&<ArrowUpRight size={16} aria-hidden="true"/>}
            </Link>
            {!searching && <button aria-label={"Remove "+item.title+" from saved"} onClick={()=>remove(item.href,item.title)}><X size={17}/></button>}
          </div>)}
          {opened && browseArchive && <Link {...resultProps(found.length)} className={s.browse}
            href={"/research?" + new URLSearchParams({q:query.trim()})} onClick={()=>dialog.current?.close()}>Search article summaries →</Link>}
          {opened&&!searching&&!found.length && <Link className={s.browse} href="/research" onClick={()=>dialog.current?.close()}>Browse the archive →</Link>}
          {opened&&!searching && <Link className={s.browse} href={deskUrl("watchlist")} onClick={()=>dialog.current?.close()}>My watchlist →</Link>}
        </div>
        {searching && <div className={results.keys} aria-hidden="true"><span>↑ ↓ Select</span><span>Enter Open</span><span>Esc Close</span></div>}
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
