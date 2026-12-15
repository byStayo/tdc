"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "./PublicationLink";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { ArrowRight, BookOpen, ChevronDown, FileText, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, SlidersHorizontal, Star } from "lucide-react";
import { NAVIGATION, type View } from "./Navigation";
import { deskUrl, type YieldSeries } from "@/lib/desk";
import { INSTRUMENT_REPORTS, instrumentReport } from "@/lib/instrument-reports";
import { hasRelatedContract, isPublicSymbol as validSymbol } from "@/lib/public-normalization";
import { lookupTicker, positioningUrl } from "@/lib/reader-search";
import type { ResearchResponse, Workspace } from "@/lib/contracts";
import type { QuickRead } from "@/lib/quick-read";
import type { closingMoves } from "@/lib/market-moves";
import MarketMark from "./MarketMark";
import PublicationHeader from "./PublicationHeader";
import ReaderInput from "./ReaderInput";
import { ReadingActions } from "./ReaderTools";
import PublicationFooter from "./PublicationFooter";
import { FilingsPanel } from "./FilingsPanel";
import { ArchivePanel, SourcesPanel } from "./EvidencePanels";
import ResearchBriefPanel from "./ResearchBriefPanel";
import { PositionFigure, TreasuryChart } from "./DeskFigure";
import { timestamp } from "./ui";

// The market brief and ETF reports never mount these tools. Keep server
// rendering on so a direct link still delivers the requested view in HTML.
const ContextRail = dynamic(() => import("./ContextRail"));
const WatchlistPanel = dynamic(() => import("./WatchlistPanel"));
const PublicMarket = dynamic(() => import("./PublicMarket"));
const PositioningPanel = dynamic(() => import("./PublicEvidencePanels").then(m => m.PositioningPanel));
const PublicNews = dynamic(() => import("./PublicEvidencePanels").then(m => m.PublicNews));

type DeskWorkspace = Pick<Workspace, "symbol" | "fetchedAt" | "archive" | "sources" | "filings" | "positioning" | "macro"> & {
  quotes: Workspace["quotes"]["data"];
  close?: ReturnType<typeof closingMoves>[number];
};

const labels = {
  brief: "Market brief", reports: "ETF reports", market: "Charts & technicals",
  positioning: "Positioning", news: "News & filings", archive: "Article archive",
  watchlist: "Watchlist", sources: "Sources",
};
const toolLabels = { ...labels, market: "Charts", positioning: "Futures positioning", news: "News" };

export default function ResearchDesk({ view, workspace, brief, overview, yields, clocks }: {
  view: View;
  workspace: DeskWorkspace;
  brief: ResearchResponse | null;
  overview: QuickRead | null;
  yields: YieldSeries[];
  clocks: { id: string; name: string; url: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const symbol = workspace.symbol;
  const report = instrumentReport(symbol);
  const reading = view === "brief" || view === "reports";
  const panel = useSearchParams().get("panel");
  const inFilings = view === "news" && panel === "filings";
  const [wide, setWide] = useState(false);
  const [search, setSearch] = useState("");
  const [searchError, setSearchError] = useState("");
  const menu = useRef<HTMLDetailsElement>(null);
  const locationKey = view + "/" + symbol;
  const previous = useRef(locationKey);
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [storageReady, setStorageReady] = useState(false);
  const [storageMessage, setStorageMessage] = useState("");
  const [watchlistInput, setWatchlistInput] = useState("");
  const [watchlistError, setWatchlistError] = useState("");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const searchRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    try {
      const saved = localStorage.getItem("tdc-watchlist-v1");
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed))
          setWatchlist(
            [
              ...new Set(
                parsed.filter(
                  (item): item is string =>
                    typeof item === "string" && validSymbol(item),
                ),
              ),
            ].slice(0, 30),
          );
      }
    } catch {
      setStorageMessage(
        "Device storage is unavailable. Your watchlist will last for this visit.",
      );
    }
    setStorageReady(true);
    function dismissMenu(event: Event) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target))
        menu.current.open = false;
    }
    document.addEventListener("pointerdown", dismissMenu);
    document.addEventListener("focusin", dismissMenu);
    return () => {
      document.removeEventListener("pointerdown", dismissMenu);
      document.removeEventListener("focusin", dismissMenu);
    };
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    try {
      localStorage.setItem("tdc-watchlist-v1", JSON.stringify(watchlist));
    } catch {
      setStorageMessage(
        "Device storage is unavailable. Your watchlist will last for this visit.",
      );
    }
  }, [watchlist, storageReady]);

  function toggleWatch(next: string, at = 0) {
    if (!watchlist.includes(next) && watchlist.length >= 30) {
      setWatchlistError(
        "Your watchlist holds up to 30 symbols. Remove one before adding another.",
      );
      navigate("watchlist");
      return;
    }
    setWatchlist((current) =>
      current.includes(next)
        ? current.filter((item) => item !== next)
        : [...current.slice(0, at), next, ...current.slice(at)],
    );
    setWatchlistError("");
  }
  function addWatchlist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = lookupTicker(watchlistInput);
    if (!validSymbol(next)) {
      setWatchlistError("Enter a valid ticker, such as SPY or BRK.B.");
      return;
    }
    if (watchlist.includes(next)) {
      setWatchlistError(`${next} is already in your watchlist.`);
      return;
    }
    if (watchlist.length >= 30) {
      setWatchlistError(
        "Your watchlist holds up to 30 symbols. Remove one before adding another.",
      );
      return;
    }
    setWatchlist((current) => [next, ...current]);
    event.currentTarget.querySelector("input")?.blur();
    setWatchlistInput("");
    setWatchlistError("");
  }
  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("tdc-theme", next);
    } catch {
      /* Theme remains usable for the current visit. */
    }
  }

  useEffect(() => {
    if (locationKey === previous.current) return;
    previous.current = locationKey;
    if (menu.current) menu.current.open = false;
    setSearch("");
    setSearchError("");
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo(0,0);
  }, [locationKey]);

  function navigate(next: View, ticker = symbol) {
    startTransition(() => router.push(deskUrl(next, ticker)));
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = lookupTicker(search);
    if (!validSymbol(next)) {
      setSearchError("Enter a ticker such as SPY or BRK.B.");
      searchRef.current?.focus();
      return;
    }
    setSearch("");
    setSearchError("");
    searchRef.current?.blur();
    // Stay on a tool when changing its ticker. A covered fund opens its
    // own publication directly from the brief, watchlist or archive.
    if (view === "news") startTransition(()=>router.push(deskUrl("news",next)+"&panel=headlines"));
    else if (view === "market") navigate(view, next);
    else navigate(instrumentReport(next) || view === "reports" ? "reports" : "market", next);
  }
  const refresh = () => startTransition(() => router.refresh());
  const openMarket = (ticker: string) => navigate(instrumentReport(ticker)?"reports":"market", ticker);
  function toolLink(next: View) {
    if (next === "archive") return "/research";
    if (next === "brief") return "/research-desk";
    if (next === "positioning") {
      const related = hasRelatedContract(symbol) && (symbol !== "SPY" || view === "reports");
      return related ? positioningUrl(symbol) : deskUrl("positioning");
    }
    return deskUrl(next, next === "reports" && !report ? "SPY" : symbol);
  }
  const navigation = (desktop: boolean) => <nav className="desk-links" aria-label={desktop?"Research tools":"Research sections"}>
    {desktop && <strong className="desk-group">Research tools</strong>}
    {NAVIGATION.filter(item=>!desktop||!["brief","reports","archive"].includes(item.id)).map(item => {
      const href = toolLink(item.id);
      const link = <Link prefetchOnIntent key={item.id} href={href} data-tool={item.id}
        aria-current={view === item.id && !(desktop && inFilings) ? "page" : undefined}
        onClick={() => { if (menu.current) menu.current.open = false; }}>
        <item.icon size={desktop ? 17 : 16} aria-hidden="true" />{(desktop ? toolLabels : labels)[item.id]}
      </Link>;
      if (!desktop || item.id !== "news") return link;
      return [link, <Link key="filings" prefetchOnIntent data-tool="filings" href={href+"&panel=filings"}
        aria-current={inFilings ? "page" : undefined}>
        <FileText size={17} aria-hidden="true" />SEC filings
      </Link>];
    })}
  </nav>;
  const market = <PublicMarket key={symbol} symbol={symbol} theme={theme} compact={reading} close={workspace.close}
    storageReady={storageReady} isWatched={watchlist.includes(symbol)} onWatch={() => toggleWatch(symbol)} />;
  const quickCharts = new Set([...INSTRUMENT_REPORTS.map(fund=>fund.symbol), ...watchlist.slice(0,6), symbol]);
  const tickerSearch = (view==="market" || view==="news") && <>
    <form className="ticker-search" role="search" action="/research-desk" onSubmit={submitSearch}>
      <Search size={17} aria-hidden="true" />
      <label htmlFor="ticker-search" className="sr-only">Search a ticker symbol</label>
      <input type="hidden" name="section" value={view} />
      {view==="news" && <input type="hidden" name="panel" value="headlines" />}
      <ReaderInput id="ticker-search" type="search" name="symbol" inputRef={searchRef} value={search}
        onValue={value => { setSearch(value); setSearchError(""); }}
        placeholder={view==="news" ? "Company, fund or ticker" : "Chart a fund, company or ticker"} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoCorrect="off" enterKeyHint="search"
        aria-describedby={searchError ? "search-error" : undefined} aria-invalid={!!searchError} maxLength={48} />
      <button type="submit" className="search-submit" aria-label="Load ticker"><ArrowRight size={17}/></button>
    </form>
    {view==="news" && searchError && <p className="desk-error" id="search-error" role="alert">{searchError}</p>}
  </>;
  return <div className="research-app">
    <a className="skip-link" href="#main-content">Skip to research</a>
    <PublicationHeader active="desk" theme={theme} onToggleTheme={toggleTheme} />
    <div className="desk-shell" data-view={view} data-wide={reading && wide}>
        <div className="desk-mast" data-reading={reading}>
        <h1 ref={headingRef} tabIndex={-1}>
            {reading ? <>
              <span className="desk-compact-name">Research Desk<span className="sr-only"> {view==="reports"?symbol+" ":""}{labels[view]}</span></span>
              <span className="desk-reading-name">{view === "brief" ? "Market brief" : report ? symbol + " · " + report.name : symbol}</span>
            </> : labels[view]}
          </h1>
          {reading && brief?.data && brief.createdAt && <time className="desk-published" dateTime={brief.createdAt}>Published {timestamp(brief.createdAt)}</time>}
          {reading && (view==="brief" || report) && <ReadingActions href={deskUrl(view,view==="brief"?"SPY":symbol)}/>}
          {reading && <button type="button" className="desk-layout" aria-controls="desk-navigation"
            title={wide ? "Move reports and tools to the sidebar" : "Move reports and tools above the story"}
            disabled={!storageReady} onClick={()=>setWide(!wide)}>
            {wide ? <><PanelLeftOpen size={17} aria-hidden="true" />Show sidebar</>
              : <><PanelLeftClose size={17} aria-hidden="true" />Wide view</>}
          </button>}
        <details suppressHydrationWarning ref={menu} className="desk-menu" onKeyDown={event => {
          if (event.key === "Escape") {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary><SlidersHorizontal size={16} aria-hidden="true" /> Tools <ChevronDown size={15} aria-hidden="true" /></summary>{navigation(false)}
        </details>
          {view==="market" && tickerSearch}
          {!reading && view!=="watchlist" && <button className="icon-button workspace-refresh" aria-label="Refresh workspace"
          title="Refresh workspace" onClick={refresh} disabled={pending}>
          <RefreshCw size={17} className={pending ? "spin" : ""} />
          </button>}
      </div>
      <div id="desk-navigation" className="desk-navigator" data-reading={reading}>
        <strong className="desk-identity">Research Desk</strong>
        <nav className="report-switch" aria-label="Published research">
          <Link prefetchOnIntent href="/research-desk" aria-current={view === "brief" ? "page" : undefined}>
            <BookOpen className="desk-brief-icon" size={17} aria-hidden="true"/><span className="desk-long-label">Market brief</span>
          </Link>
          <strong className="desk-group">ETF reports</strong>
          {INSTRUMENT_REPORTS.map(fund => <Link prefetchOnIntent key={fund.symbol} data-market={fund.symbol}
            href={deskUrl("reports", fund.symbol)} aria-current={view === "reports" && fund.symbol === symbol ? "page" : undefined}
            title={fund.name+" · "+fund.symbol+" report"}>
            <MarketMark symbol={fund.symbol}/><b>{fund.symbol}</b><span>{fund.name}</span></Link>)}
        </nav>
        {navigation(true)}
      </div>
      <main id="main-content" aria-busy={pending} tabIndex={-1}>
        {view==="market" && searchError && <p className="desk-error" id="search-error" role="alert">{searchError}</p>}
        <span className="sr-only" role="status">{pending ? "Updating research" : labels[view] + (view === "brief" ? "" : " " + symbol)}</span>
        {!report && view === "market" && <div className="notice ticker-coverage-notice" role="status">
          <p>No published report for <strong>{symbol}</strong>. The chart below depends on TradingView coverage. <Link href="/research-desk">Read the market brief</Link>.</p>
        </div>}
        {reading && <ResearchBriefPanel key={brief?.createdAt+"-"+(brief?.symbol ?? "market")} symbol={symbol} clocks={clocks} brief={brief} overview={overview} busy={pending}
          onGenerate={refresh} instrumentEdition={view === "reports"}
          figure={view === "brief" && yields.length ? <TreasuryChart series={yields} />
            : view === "reports" && report && workspace.positioning?.data.some(row => row.contractCode === report.contractCode)
              ? <PositionFigure symbol={symbol} positions={workspace.positioning}/> : undefined} />}
        {reading && (view==="brief" || report) && <nav className="desk-next" aria-label="Related research">
          <Link href={view==="brief"?"/?view=signals":"/?view=signals&scope="+symbol}>See {view==="brief"?"market":symbol} signals <ArrowRight size={16}/></Link>
          <Link prefetch={false} href={deskUrl("market",symbol)}>{symbol} chart <ArrowRight size={16}/></Link>
          <Link href={deskUrl("watchlist",symbol)}>My watchlist <ArrowRight size={16}/></Link>
        </nav>}
        {!reading && view!=="watchlist" && <Link className="desk-back" href={report&&view==="market"?deskUrl("reports",symbol):"/research-desk"}>
          ← {report&&view==="market"?"Read the "+symbol+" report":"Market brief"}
        </Link>}
        {view==="market" && <nav className="desk-chart-links" aria-label="Switch chart">
          {Array.from(quickCharts,ticker=>{
            const fund=instrumentReport(ticker);
            return <Link key={ticker} prefetchOnIntent data-market={ticker} href={deskUrl("market",ticker)}
            aria-label={ticker+" chart"} aria-current={ticker===symbol ? "page" : undefined}>
            {fund && <MarketMark symbol={fund.symbol}/>}
            {watchlist.includes(ticker) && <Star size={13} fill="currentColor" aria-hidden="true"/>}{ticker}
          </Link>})}
          <Link href={deskUrl("watchlist",symbol)}>Watchlist <ArrowRight size={14} aria-hidden="true"/></Link>
        </nav>}
        {view!=="reports" && <div className={view === "watchlist" || reading ? "desk-columns desk-wide" : "desk-columns"}>
          <div className="view-stack" key={locationKey}>
            {view === "market" && market}
            {view === "brief" && <>
              <FilingsPanel filings={workspace.filings} loading={false} compact
                onViewAll={() => startTransition(()=>router.push(deskUrl("news",symbol)+"&panel=filings"))} />
              <ArchivePanel archive={workspace.archive} />
            </>}
            {view === "positioning" && <PositioningPanel positioning={workspace.positioning}
              initialFilter={symbol} loading={false}/>}
            {view === "news" && <PublicNews symbol={symbol} theme={theme} filings={workspace.filings} loading={false} tickerSearch={tickerSearch}/>}
            {view === "sources" && <SourcesPanel sources={workspace.sources} loading={false} publicMode/>}
            {view === "watchlist" && <WatchlistPanel publicMode storageReady={storageReady} watchlist={watchlist} symbol={symbol}
              quotes={workspace.quotes} watchlistInput={watchlistInput} watchlistError={watchlistError}
              storageMessage={storageMessage} onInput={value => { setWatchlistInput(value); setWatchlistError(""); }}
              onAdd={addWatchlist} onToggle={toggleWatch} onSelect={openMarket}/>}
          </div>
          {!reading && view !== "watchlist" && <ContextRail publicMode workspace={workspace} quotes={workspace.quotes}
            watchlist={watchlist} symbol={symbol} loading={false} onNavigate={navigate} onSelect={ticker=>navigate("market",ticker)} />}
        </div>}
        {!reading && view !== "watchlist" && <p className="desk-saved">Research updated {timestamp(workspace.fetchedAt)}. Each source shows its own observation date.</p>}
      </main>
    </div>
    <PublicationFooter />
  </div>;
}
