import { pageMetadata } from "@/lib/metadata";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import PublicationHeader from "@/components/PublicationHeader";
import PublicationFooter from "@/components/PublicationFooter";
import layout from "@/components/MorningBoard.module.css";
import type { Roadmap } from "@/scripts/product-roadmap";
import type { SessionMonitor } from "@/lib/consensus/session-monitor";
import checked from "@/lib/consensus/monitor-current.json";
import RoadmapBoard from "./RoadmapBoard";
import { panelBalance } from "@/lib/consensus/directional-panel";
import { publicationValue } from "@/lib/publication-value";

export const metadata = pageMetadata("/roadmap", "Research Roadmap & Forecast Evidence",
  "Compare ETF coverage, published votes, unresolved prices and measured outcomes. Follow the evidence required before a signal can contribute to a forecast.");

const releasedRoadmap = publicationValue(async () => {
  // Generated from the verified edition and public ledger by predev and prebuild.
  const data: Roadmap = JSON.parse(await readFile(join(process.cwd(), "public/research/roadmap.json"), "utf8"));
  const balances = Object.fromEntries(data.directions.instruments.map(item=>[item.instrument,panelBalance(item.rows)]));
  return { data, balances };
});

export default async function RoadmapPage() {
  const { data, balances } = await releasedRoadmap();
  return <div className={layout.board}>
    <a href="#progress" className={layout.skip}>Skip to progress</a>
    <PublicationHeader active="roadmap" />
    <RoadmapBoard data={data} balances={balances} monitor={data.sessionCheck ?? checked as SessionMonitor} />
    <PublicationFooter />
  </div>;
}
