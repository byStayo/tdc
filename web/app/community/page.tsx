import { pageMetadata } from "@/lib/metadata";
import Link from "@/components/PublicationLink";
import { ArrowRight } from "lucide-react";
import PublicationHeader from "@/components/PublicationHeader";
import PublicationFooter from "@/components/PublicationFooter";
import CommunityPanel from "@/components/CommunityPanel";
import MarketMark from "@/components/MarketMark";
import { instrumentReport } from "@/lib/instrument-reports";
import { INSTRUMENTS } from "@/lib/consensus/types";
import layout from "@/components/MorningBoard.module.css";
import HostedSentiment from "./HostedSentiment";
import styles from "./community.module.css";

export const metadata = pageMetadata("/community", "Market Conversation · ETF Sentiment",
  "Explore discussion of five ETFs across Bluesky, X, Reddit, news and prediction markets. Compare sources, coverage and timing separately from official forecasts.");

export default async function CommunityPage({ searchParams }: {
  searchParams: Promise<{ scope?: string | string[] }>;
}) {
  const { scope } = await searchParams;
  const fund = INSTRUMENTS.find(f => f === scope) ?? "MARKET";
  return <div className={layout.board}>
    <a href="#community" className={layout.skip}>Skip to community</a>
    <PublicationHeader active="community" />
    <main className={styles.main} id="community" tabIndex={-1}>
      <div className={styles.lead}>
        <div>
          <div className={styles.kicker}>Community research</div>
          <h1>Market conversation<span>.</span></h1>
          <p className={styles.intro}>Compare how people talk about the market and five ETFs. These readings stay outside the forecast and archive.</p>
        </div>
        <Link className={styles.returnLink} prefetchOnIntent href={fund === "MARKET" ? "/research-desk" : "/research-desk?report=" + fund}>
          {fund === "MARKET" ? "Read the daily brief" : "Read the " + fund + " report"} <ArrowRight size={16}/>
        </Link>
      </div>
      <nav aria-label="Community coverage" className={styles.funds}>
        {INSTRUMENTS.map(id => <Link key={id} href={id === "MARKET" ? "/community" : "/community?scope=" + id}
          data-market={id} aria-current={fund === id ? "page" : undefined} prefetchOnIntent scroll={false}>
          {id === "MARKET" ? "Market" : <><MarketMark symbol={id}/><span>{id}<small>{instrumentReport(id)?.name}</small></span></>}
        </Link>)}
      </nav>
      <div className={styles.grid}>
        <HostedSentiment key={fund} fund={fund} />
        <CommunityPanel instrument={fund} historical={false} />
      </div>
      <div className={styles.outro}>
        <p>Each source covers different people, material and time periods. A bullish comment can describe something that has already happened.</p>
        <Link prefetchOnIntent href={`/roadmap?scope=${fund}&horizon=daily`}>Follow signal testing <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
    </main>
    <PublicationFooter />
  </div>;
}
