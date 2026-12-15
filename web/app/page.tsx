import community from "@/lib/community-current.json";
import { currentCommunity } from "@/lib/community";
import MorningBoard from "@/components/MorningBoard";
import { briefingPerformance, briefingSummary, packEdition } from "@/lib/edition-display";
import { publishedMoves } from "@/lib/published-moves";
import { publishedSnapshot } from "@/lib/consensus/published-snapshot";
import { freezeConsensus } from "@/lib/consensus/as-issued";
import { FAMILIES } from "@/lib/consensus/registry";
import { publicationValue } from "@/lib/publication-value";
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
// Validate before reusing any derived fields. The issue, ledger and studies
// are release artifacts. Community eligibility still uses the current time.
const issuedBriefing = publicationValue(() => {
  validateKibotResearch(kibotResearch, history[0]);
  validateOutcomeIndex(outcomes);
  const snapshot = publishedSnapshot();
  return {
    snapshot,
    initial: briefingSummary(snapshot, history, publishedMoves(snapshot)),
    packed: publicationValue(() => packEdition(snapshot.consensus ? snapshot : freezeConsensus(snapshot))),
    dailySettlements: recentDailySettlements(history, outcomes, performance.generatedAt),
    results: briefingPerformance(performance as PerformanceReport),
    studies: kibotResearch,
  };
});

export default async function Page({searchParams}: {searchParams: Promise<{view?: string | string[]}>}) {
  const view = (await searchParams).view;
  const { snapshot, initial, packed, dailySettlements, results, studies } = issuedBriefing();
  const signals = (Array.isArray(view) ? view[0] : view) === "signals";
  const inline = signals || !snapshot.consensus || !history.some(item => item.id === snapshot.id);
  return (
    <>
    <StructuredData data={{ "@type": "WebSite", name: "The Daily Consensus", url: siteUrl }} />
    <MorningBoard
      communityEnabled={currentCommunity(community) !== null}
      key={snapshot.id}
      initial={initial}
      families={FAMILIES}
      details={inline ? packed() : null}
      history={history as HistoryEntry[]}
      dailySettlements={dailySettlements}
      performance={results}
      experiments={experiments}
      kibotResearch={studies}
    />
    </>
  );
}
