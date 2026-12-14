"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronDown, RefreshCw, Search } from "lucide-react";
import { NAVIGATION, type View } from "./Navigation";
import { deskUrl, type YieldSeries } from "@/lib/desk";
import { INSTRUMENT_REPORTS, instrumentReport } from "@/lib/instrument-reports";
import { isPublicSymbol as validSymbol } from "@/lib/public-normalization";
import type { ResearchResponse, Workspace } from "@/lib/contracts";
import PublicationHeader from "./PublicationHeader";
import PublicationFooter from "./PublicationFooter";
import ContextRail from "./ContextRail";
import WatchlistPanel from "./WatchlistPanel";
import PublicMarket from "./PublicMarket";
import { FilingsPanel, PositioningPanel, PublicNews } from "./PublicEvidencePanels";
import { ArchivePanel, SourcesPanel } from "./EvidencePanels";
import ResearchBriefPanel from "./ResearchBriefPanel";
import { PositionFigure, TreasuryChart } from "./DeskFigure";
import { timestamp } from "./ui";

const DEFAULT_WATCHLIST = ["SPY", "QQQ", "IWM", "TLT", "GLD"];
const labels = {
  brief: "Daily brief", reports: "ETF reports", market: "Market & technicals",
  positioning: "Positioning", news: "News & filings", archive: "Archive",
  watchlist: "Watchlist", sources: "Sources",
};

export default function ResearchDesk({ view, workspace, brief, yields, clocks }: {
  view: View;
  workspace: Workspace;
  brief: ResearchResponse | null;
  yields: YieldSeries[];
  clocks: { id: string; name: string; url: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const symbol = workspace.symbol;
  const report = instrumentReport(symbol);
  const reading = view === "brief" || view === "reports";
  const [search, setSearch] = useState("");
  const [searchError, setSearchError] = useState("");
  const menu = useRef<HTMLDetailsElement>(null);
  const locationKey = view + "/" + symbol;
  const previous = useRef(locationKey);
  const [watchlist, setWatchlist] = useState(DEFAULT_WATCHLIST);
  const [storageReady, setStorageReady] = useState(false);
  const [storageMessage, setStorageMessage] = useState("");
  const [watchlistInput, setWatchlistInput] = useState("");
  const [watchlistError, setWatchlistError] = useState("");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const searchRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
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
      const savedTheme = localStorage.getItem("tdc-theme");
      const nextTheme = savedTheme === "light" ? "light" : "dark";
      setTheme(nextTheme);
      document.documentElement.dataset.theme = nextTheme;
    } catch {
      setStorageMessage(
        "Device storage is unavailable. Your watchlist will last for this visit.",
      );
    }
    setStorageReady(true);
    function shortcut(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) &&
        !target.isContentEditable
      ) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }
    function dismissMenu(event: Event) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target))
        menu.current.open = false;
    }
    document.addEventListener("pointerdown", dismissMenu);
    document.addEventListener("focusin", dismissMenu);
    window.addEventListener("keydown", shortcut);
    return () => {
      document.removeEventListener("pointerdown", dismissMenu);
      document.removeEventListener("focusin", dismissMenu);
      window.removeEventListener("keydown", shortcut);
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

  function toggleWatch(next: string) {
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
        : [...current, next],
    );
    setWatchlistError("");
  }
  function addWatchlist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = watchlistInput.trim().toUpperCase().replace(/^\$/, "");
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
    setWatchlist((current) => [...current, next]);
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
  }, [locationKey]);

  function navigate(next: View, ticker = symbol) {
    startTransition(() => router.push(deskUrl(next, ticker)));
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = search.trim().toUpperCase().replace(/^\$/, "");
    if (!validSymbol(next)) {
      setSearchError("Enter a ticker such as SPY or BRK.B.");
      searchRef.current?.focus();
      return;
    }
    setSearch("");
    setSearchError("");
    // Stay on a tool when changing its ticker. A covered fund opens its
    // own publication directly from the brief, watchlist or archive.
    if (view === "news" || view === "market" || view === "positioning") navigate(view, next);
    else navigate(instrumentReport(next) || view === "reports" ? "reports" : "market", next);
  }
  const refresh = () => startTransition(() => router.refresh());
  const openMarket = (ticker: string) => navigate("market", ticker);
  const navigation = <nav className="desk-links" aria-label="Research sections">
    {NAVIGATION.map(item => <Link prefetch={false} key={item.id}
      href={deskUrl(item.id, item.id === "reports" && !report ? "SPY" : symbol)}
      aria-current={view === item.id ? "page" : undefined}
      onClick={() => { if (menu.current) menu.current.open = false; }}>
      <item.icon size={16} aria-hidden="true" />{labels[item.id]}
    </Link>)}
  </nav>;
  const market = <PublicMarket key={symbol} symbol={symbol} theme={theme} compact={reading}
    isWatched={watchlist.includes(symbol)} onWatch={() => toggleWatch(symbol)} />;
  return <div className="research-app">
    <a className="skip-link" href="#main-content">Skip to research</a>
    <PublicationHeader active="desk" theme={theme} onToggleTheme={toggleTheme} />
    <div className="desk-shell">
      <div className="desk-mast">
        <h1 ref={headingRef} tabIndex={-1}>Research desk<span>.</span>
          <span className="sr-only"> {view === "reports" ? symbol + " " : ""}{labels[view]}</span>
        </h1>
        <details ref={menu} className="desk-menu" onKeyDown={event => {
          if (event.key === "Escape") {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary>Sections <ChevronDown size={15} aria-hidden="true" /></summary>{navigation}
        </details>
        <form className="ticker-search" role="search" action="/research-desk" onSubmit={submitSearch}>
          <Search size={17} aria-hidden="true" />
          <label htmlFor="ticker-search" className="sr-only">Search a ticker symbol</label>
          <input id="ticker-search" name="report" ref={searchRef} value={search}
            onChange={event => { setSearch(event.target.value); setSearchError(""); }}
            placeholder="Search a ticker" autoComplete="off" autoCapitalize="characters" spellCheck={false}
            aria-describedby={searchError ? "search-error" : undefined} aria-invalid={!!searchError} maxLength={16} />
          <button type="submit" className="search-submit" aria-label="Load ticker"><ArrowRight size={17}/></button>
          <kbd aria-hidden="true">/</kbd>
        </form>
        <button className="icon-button workspace-refresh" aria-label="Refresh workspace"
          title="Refresh workspace" onClick={refresh} disabled={pending}>
          <RefreshCw size={17} className={pending ? "spin" : ""} />
        </button>
      </div>
      {searchError && <p className="desk-error" id="search-error" role="alert">{searchError}</p>}
      <div className="desk-desktop">{navigation}</div>
      <main id="main-content" aria-busy={pending}>
        <span className="sr-only" role="status">{pending ? "Updating research" : labels[view] + (view === "brief" ? "" : " " + symbol)}</span>
        {reading && <nav className="report-switch" aria-label="Published research">
          <Link prefetch={false} href="/research-desk" aria-current={view === "brief" ? "page" : undefined}>Market</Link>
          {INSTRUMENT_REPORTS.map(fund => <Link prefetch={false} key={fund.symbol}
            href={deskUrl("reports", fund.symbol)} aria-current={view === "reports" && fund.symbol === symbol ? "page" : undefined}
            title={fund.name}>{fund.symbol}<span>{fund.name}</span></Link>)}
        </nav>}
        {!report && view === "market" && <div className="notice ticker-coverage-notice" role="status">
          <p>No published report for <strong>{symbol}</strong>. The chart below depends on TradingView coverage. <Link href="/research-desk">Read the market brief</Link>.</p>
        </div>}
        {reading && <ResearchBriefPanel symbol={symbol} clocks={clocks} brief={brief} busy={pending}
          onGenerate={refresh} instrumentEdition={view === "reports"}
          figure={view === "brief" && yields.length ? <TreasuryChart series={yields} />
            : view === "reports" && report && workspace.positioning?.data.some(row => row.contractCode === report.contractCode)
              ? <PositionFigure symbol={symbol} positions={workspace.positioning}/> : undefined} />}
        <div className={view === "watchlist" ? "desk-columns desk-wide" : "desk-columns"}>
          <div className="view-stack" key={locationKey}>
            {(reading || view === "market") && market}
            {view === "brief" && <>
              <FilingsPanel filings={workspace.filings} loading={false} compact onViewAll={() => navigate("news")} />
              <ArchivePanel archive={workspace.archive} loading={false} compact onViewAll={() => navigate("archive")} />
            </>}
            {view === "positioning" && <PositioningPanel positioning={workspace.positioning} loading={false}/>}
            {view === "news" && <PublicNews symbol={symbol} theme={theme} filings={workspace.filings} loading={false}/>}
            {view === "archive" && <ArchivePanel archive={workspace.archive} loading={false}/>}
            {view === "sources" && <SourcesPanel sources={workspace.sources} loading={false} publicMode/>}
            {view === "watchlist" && <WatchlistPanel publicMode watchlist={watchlist} symbol={symbol}
              quotes={workspace.quotes.data} watchlistInput={watchlistInput} watchlistError={watchlistError}
              storageMessage={storageMessage} onInput={value => { setWatchlistInput(value); setWatchlistError(""); }}
              onAdd={addWatchlist} onToggle={toggleWatch} onSelect={openMarket}/>}
          </div>
          {view !== "watchlist" && <ContextRail publicMode workspace={workspace} quotes={workspace.quotes.data}
            watchlist={watchlist} symbol={symbol} loading={false} onNavigate={navigate} onSelect={openMarket} />}
        </div>
        <p className="desk-saved">Workspace saved {timestamp(workspace.fetchedAt)}. Each source shows its own observation date.</p>
      </main>
    </div>
    <PublicationFooter />
  </div>;
}
