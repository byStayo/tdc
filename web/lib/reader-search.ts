import { deskUrl } from "./desk.ts";
import { INSTRUMENT_REPORTS } from "./instrument-reports.ts";
import { EDITORIAL_ISSUERS, isPublicSymbol } from "./public-normalization.ts";

export type ReaderPage = { href: string; title: string; note: string; keywords?: string };
export type ArticleLink = [string, string, string];

// The bare positioning page compares all contracts. Explicit SPY means the
// S&P 500 contract, even though SPY is the default chart symbol.
export function positioningUrl(symbol: string) {
  return deskUrl("positioning", symbol) + (symbol === "SPY" ? "&symbol=SPY" : "");
}

export const issuerNames: Record<string, string> = {
  AAPL: "Apple", MSFT: "Microsoft", NVDA: "NVIDIA", WMT: "Walmart",
};

export function lookupTicker(query: string) {
  const term = query.trim().toUpperCase();
  return EDITORIAL_ISSUERS.find(({ticker})=>issuerNames[ticker]?.toUpperCase() === term)?.ticker ?? term.replace(/^\$/, "");
}
const reports = INSTRUMENT_REPORTS.map(f => ({
  href: deskUrl("reports", f.symbol), title: f.symbol + " · " + f.name, note: "ETF report",
}));

export const firstChoices: ReaderPage[] = [
  { href: "/research-desk", title: "Market brief", note: "Research Desk · Treasury yields", keywords: "yield curve rates bond 2y 10y 30y" },
  ...reports,
];
const pages: ReaderPage[] = [
  ...firstChoices,
  { href: "/", title: "Today", note: "Market moves and outlook" },
  { href: "/?view=signals", title: "Signals", note: "Votes, data and sources" },
  { href: "/?view=history", title: "History", note: "Past editions and results" },
  { href: "/research", title: "Article archive", note: "Search all stories" },
  { href: deskUrl("watchlist"), title: "Watchlist", note: "Your tickers on this device" },
  { href: deskUrl("market"), title: "Charts and technicals", note: "Market tools", keywords: "price stocks" },
  { href: deskUrl("positioning"), title: "Futures positioning", note: "CFTC · dealers and funds" },
  { href: deskUrl("news"), title: "News and filings", note: "Company announcements", keywords: "newsletter" },
  { href: deskUrl("news")+"&panel=filings", title: "SEC filings", note: "Company disclosures and financial statements", keywords: "EDGAR" },
  { href: deskUrl("sources"), title: "Research sources", note: "Data providers and publication times" },
  { href: "/research/connections.html", title: "All sources", note: "Signal groups and data connections" },
  { href: "/community", title: "Community", note: "Market conversation" },
  { href: "/roadmap", title: "Research roadmap", note: "Forecast progress and testing" },
  { href: "/methodology", title: "How it works", note: "Methodology and sources" },
];

// Only surface combinations the publication can open directly. A generic
// search (e.g. "chart") should take readers to the tool, not list every ETF.
function routes(symbol: string, name: string, fund: boolean): ReaderPage[] {
  const chart = { title: symbol+" chart", note: name+" · Price and technicals", href: deskUrl("market",symbol), keywords: "charts graph" };
  const headlines = { title: symbol+" news", note: name+" · Headlines", href: deskUrl("news",symbol)+"&panel=headlines" };
  return fund ? [
    chart,
    { title: symbol+" positioning", note: name+" · Related futures", href: positioningUrl(symbol), keywords: "CFTC positions" },
    { title: symbol+" signals", note: name+" · Votes and data", href: "/?view=signals&scope="+symbol },
    { title: "Market headlines", note: "Broad market news", href: deskUrl("news",symbol)+"&panel=headlines", keywords: symbol+" "+name },
  ] : [
    chart,
    { title: name+" filings", note: symbol+" · SEC documents", href: deskUrl("news",symbol)+"&panel=filings", keywords: "EDGAR disclosures" },
    headlines,
  ];
}

const subjects = [
  ...INSTRUMENT_REPORTS.map(f => ({ symbol:f.symbol, name:f.name, links:routes(f.symbol, f.name, true) })),
  ...EDITORIAL_ISSUERS.map(({ticker}) => {
    const name = issuerNames[ticker] ?? ticker;
    return { symbol:ticker, name, links:routes(ticker, name, false) };
  }),
];

export function readerIndex(articles: ArticleLink[]): ReaderPage[] {
  return [...pages, ...articles.map(([href,title,note]) => ({href,title,note}))];
}

export function searchReader(query: string, index: ReaderPage[]): ReaderPage[] {
  const raw = query.trim();
  const term = raw.toLowerCase().replace(/(^|\s)\$(?=[a-z])/g,"$1").replace(/^\$$/,"").trim();
  if (!term) return firstChoices;
  const terms = term.split(/\s+/).filter(t => !(t==="chart" && /yield|treasury/.test(term)));
  const matches = (p: ReaderPage) => {
    const words = [p.title,p.note,p.keywords].join(" ").toLowerCase();
    return terms.every(t=>words.includes(t));
  };
  const results = index.filter(matches);
  // Accept names typed with spaces, such as "Nasdaq 100 chart".
  const subject = subjects.find(({symbol,name}) =>
    terms.includes(symbol.toLowerCase()) || name.toLowerCase().split(/[\s-]+/).every(word=>terms.includes(word)));
  if (subject) {
    const direct = subject.links.filter(matches);
    const report = results.find(p=>p.href === deskUrl("reports",subject.symbol));
    return report ? [report, ...direct, ...results.filter(p=>p!==report)] : [...direct, ...results];
  }

  // Uncovered symbols can use the hosted lookup. They have no local report.
  const explicitChart = term.match(/^(?:chart\s+(\S+)|(\S+)\s+chart)$/);
  if (!results.length && explicitChart) {
    const ticker = (explicitChart[1] || explicitChart[2]).toUpperCase();
    if (isPublicSymbol(ticker) && (ticker.length <= 5 || raw.includes("$") || raw.includes(ticker))) {
      return [{ title: ticker+" chart", href:deskUrl("market",ticker), note:"Check chart availability" }];
    }
  }
  const symbol = term.toUpperCase();
  if (isPublicSymbol(symbol) && (raw.startsWith("$") || (!results.length && (symbol.length <= 5 || raw === symbol)))) {
    results.push({ title: "Look up " + symbol, href: deskUrl("market", symbol), note: "Check chart availability" });
  }
  return results;
}
