import { notFound } from "next/navigation";
import { getPublicWorkspace } from "@/lib/public-market";
import { getPublishedBrief } from "@/lib/published-brief";
import { getPublishedInstrumentBrief } from "@/lib/published-instrument-reports";
import { publishedSnapshot } from "@/lib/consensus/published-snapshot";
import { deskSelection, deskUrl, treasuryContext } from "@/lib/desk";
import { pageMetadata } from "@/lib/metadata";
import currentReview from "@/lib/consensus/reviewed-developments.json";
import type { ReviewedSource } from "@/lib/consensus/reviewed";
import { siteUrl } from "@/lib/site";
import StructuredData from "@/components/StructuredData";
import ResearchDesk from "@/components/ResearchDesk";
import "./panels.css";
import "./desk.css";

type Props = { searchParams: Promise<Parameters<typeof deskSelection>[0]> };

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
  // Send only the rows this view can display. The full collections stay available
  // on their own links and through the existing public API.
  if (view !== "archive") workspace.archive = workspace.archive.slice(0, view === "brief" ? 2 : 0);
  if (workspace.filings && view !== "news") workspace.filings.data = workspace.filings.data.slice(0, view === "brief" ? 3 : 0);
  if (view === "brief" || view === "reports") {
    workspace.sources = [];
    delete workspace.macro;
    if (view === "brief") delete workspace.positioning;
    else {
      delete workspace.filings;
      if (workspace.positioning) workspace.positioning.data = workspace.positioning.data
        .filter(row => row.contractCode === selection.fund?.contractCode);
    }
  }
  if (workspace.macro) workspace.macro.data = workspace.macro.data.map(series => ({
    ...series, observations: series.observations.slice(-6),
  }));
  const brief = view === "brief" ? getPublishedBrief()
    : view === "reports" ? getPublishedInstrumentBrief(symbol) : null;
  const reviewed = currentReview.sources as ReviewedSource[];
  const clocks = reviewed.filter(clock => reviewed.some(document =>
    document.publicationTimeSourceId === clock.id && brief?.sources?.some(c => c.url === document.url)))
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
    <ResearchDesk clocks={clocks} view={view} workspace={{...workspace, symbol}} brief={brief}
      yields={view === "brief" ? treasuryContext(publishedSnapshot().signals) : []} />
  </>;
}
