import community from "@/lib/community-current.json";
import { currentCommunity } from "@/lib/community";
import MorningBoard from "@/components/MorningBoard";
import { briefingPerformance, briefingSummary, packEdition } from "@/lib/edition-display";
import { publishedSnapshot } from "@/lib/consensus/published-snapshot";
import experiments from "@/lib/consensus/experiments.json";
import performance from "@/lib/consensus/performance.json";
import type { PerformanceReport } from "@/lib/consensus/performance-types";
import { validateKibotResearch } from "@/lib/consensus/kibot-research";
import history from "@/public/consensus/index.json";
import outcomes from "@/public/consensus/outcomes.json";
import { recentDailySettlements } from "@/lib/consensus/outcome-coverage-audit";
import { validateOutcomeIndex } from "@/lib/consensus/outcome-ledger";
import kibotResearch from "@/public/consensus/kibot-research.json";
import type { HistoryEntry } from "@/lib/consensus/types";
import { pageMetadata } from "@/lib/metadata";
import { siteUrl } from "@/lib/site";
import StructuredData from "@/components/StructuredData";

export const metadata = pageMetadata("/", "Morning Market Briefing & ETF Signals",
  "Compare the signals behind the market, SPY, QQQ, IWM, DIA and TLT. See which inputs count, why a call was withheld and what changed in past editions.");
export default async function Page({searchParams}: {searchParams: Promise<{view?: string | string[]}>}) {
  validateKibotResearch(kibotResearch, history[0]);
  validateOutcomeIndex(outcomes);
  const snapshot = publishedSnapshot();
  const view = (await searchParams).view;
  const signals = (Array.isArray(view) ? view[0] : view) === "signals";
  const inline = signals || !snapshot.consensus || !history.some(item => item.id === snapshot.id);
  return (
    <>
    <StructuredData data={{ "@type": "WebSite", name: "The Daily Consensus", url: siteUrl }} />
    <MorningBoard
      communityEnabled={currentCommunity(community) !== null}
      key={snapshot.id}
      initial={briefingSummary(snapshot, history)}
      details={inline ? packEdition(snapshot) : null}
      history={history as HistoryEntry[]}
      dailySettlements={recentDailySettlements(history as HistoryEntry[], outcomes, performance.generatedAt)}
      performance={briefingPerformance(performance as PerformanceReport)}
      experiments={experiments}
      kibotResearch={kibotResearch}
    />
    </>
  );
}
