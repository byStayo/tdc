import { notFound } from "next/navigation";
import { getPublicWorkspace } from "@/lib/public-market";
import { getPublishedBrief } from "@/lib/published-brief";
import { quickRead } from "@/lib/quick-read";
import { publishedMoves } from "@/lib/published-moves";
import { getPublishedInstrumentBrief } from "@/lib/published-instrument-reports";
import { publishedSnapshot } from "@/lib/consensus/published-snapshot";
import { publicationValue } from "@/lib/publication-value";
import { deskSelection, deskUrl, treasuryContext } from "@/lib/desk";
import { usesBroadMarketNews } from "@/lib/tradingview-config";
import { pageMetadata } from "@/lib/metadata";
import currentReview from "@/lib/consensus/reviewed-developments.json";
import type { ReviewedSource } from "@/lib/consensus/reviewed";
import { siteUrl } from "@/lib/site";
import StructuredData from "@/components/StructuredData";
import ResearchDesk from "@/components/ResearchDesk";
import "./panels.css";
import "./desk.css";
import "./reading.css";

type Props = { searchParams: Promise<Parameters<typeof deskSelection>[0]> };

const yields = publicationValue(() => treasuryContext(publishedSnapshot().signals));
const closes = publicationValue(() => publishedMoves(publishedSnapshot()));
const reviews = currentReview.sources as ReviewedSource[];

export async function generateMetadata({ searchParams }: Props) {
  const selection = deskSelection(await searchParams);
  if (!selection) notFound();
  const { view, symbol, fund } = selection;
  if (fund) {
    const report = getPublishedInstrumentBrief(symbol);
    return pageMetadata(deskUrl("reports", symbol), `${symbol} ETF Research · ${fund.name}`,
      (report.data?.headline ?? fund.name) + ". Read the evidence, counterpoints and source dates in the " + symbol + " report.");
  }
  const desk = pageMetadata("/research-desk", "Research Desk · Market Brief & ETF Reports",
    "Read the market brief and five ETF reports. Check Treasury yields, CFTC futures positions, company filings and the evidence behind each view.");
  if (view === "brief") return desk;
  // Utility, watchlist and unsupported ticker views are not separate publications.
  return { ...desk, alternates: undefined, robots: { index: false, follow: true } };
}

export default async function Page({ searchParams }: Props) {
  const selection = deskSelection(await searchParams);
  if (!selection) notFound();
  const { view, symbol } = selection;
  // The positioning tool filters locally across the full saved CFTC set.
  // A linked ETF selects an initial result without discarding the other contracts.
  const workspace = await getPublicWorkspace(view === "positioning" ? "MARKET" : symbol);
  if (view === "news") {
    // The news ticker sets the initial filter. Keep the full published SEC
    // collection searchable without changing the selected chart or headlines.
    if (!usesBroadMarketNews(symbol)) {
      workspace.filings = (await getPublicWorkspace("SPY")).filings;
    }
    if (workspace.filings) {
      const count = new Set(workspace.filings.data.map(f => f.cik)).size;
      workspace.filings.coverage = count + (count === 1 ? " issuer" : " issuers") + " in this publication.";
      const sec = workspace.sources.find(source => source.id === "sec");
      if (sec) {
        sec.status = workspace.filings.status;
        sec.asOf = workspace.filings.asOf;
        sec.description = workspace.filings.coverage;
      }
    }
  }
  // Project only the rows and fields used by this view. API responses and
  // saved evidence retain the complete collections.
  const rail = view !== "brief" && view !== "reports" && view !== "watchlist";
  const { archive, filings, positioning, macro } = workspace;
  const desk = {
    symbol,
    close: view === "market" ? closes().find(row => row.symbol === symbol) : undefined,
    fetchedAt: workspace.fetchedAt,
    quotes: rail || view === "watchlist" ? workspace.quotes.data : [],
    sources: rail ? workspace.sources : [],
    archive: view === "brief" ? archive.slice(0, 2) : [],
    filings: view === "news" ? filings : view === "brief" && filings
      ? { ...filings, data: filings.data.slice(0, 3) } : undefined,
    positioning: view === "positioning" ? positioning : view === "reports" && positioning
      ? { ...positioning, data: positioning.data.filter(row => row.contractCode === selection.fund?.contractCode) }
      : undefined,
    macro: rail && macro ? { ...macro, data: macro.data.map(series => ({
      ...series, observations: series.observations.slice(-6),
    })) } : undefined,
  };
  const brief = view === "brief" ? getPublishedBrief()
    : view === "reports" ? getPublishedInstrumentBrief(symbol) : null;
  const citations = new Set(brief?.sources?.map(c=>c.url));
  const usedClocks = new Set(reviews.filter(document=>citations.has(document.url)).map(document=>document.publicationTimeSourceId));
  const clocks = reviews.filter(clock => usedClocks.has(clock.id))
    .map(({ id, name, url }) => ({ id, name, url }));
  return <>
    {brief?.data && brief.createdAt && <StructuredData data={{
      "@type": "Article", headline: brief.data.headline, description: brief.data.summary,
      datePublished: brief.createdAt, mainEntityOfPage: siteUrl + deskUrl(view, view === "reports" ? symbol : "SPY"),
      image: siteUrl + "/share/" + (view === "reports" ? symbol : "research-desk"),
      author: { "@type": "Organization", name: "The Daily Consensus", url: siteUrl },
      publisher: { "@type": "Organization", name: "The Daily Consensus", url: siteUrl },
      citation: brief.sources?.map(source => source.url),
    }}/>}
    <ResearchDesk clocks={clocks} view={view} workspace={desk} brief={brief} overview={quickRead(brief)}
      yields={view === "brief" ? yields() : []} />
  </>;
}
