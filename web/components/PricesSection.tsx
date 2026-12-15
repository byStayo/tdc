"use client";

import { RANGE_POLICY, sessionRangeSource, type visibleSessionRanges } from "@/lib/consensus/regular-session-range";
import type { Instrument, Signal, Snapshot } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import { datedYear } from "./MorningDisplay";
import type { Horizon } from "@/lib/consensus/types";
import MorningMarket from "./MorningMarket";
import RegularChartTable from "./RegularChartTable";
import SessionReturns from "./SessionReturns";
import MorningComparison, { PreopenBreakdown } from "./MorningComparison";
import PriorHours from "./PriorHours";

export default function PricesSection({ snapshot, instrument, horizon, sessionRanges, chartRows, historical, theme }: {
  snapshot: Snapshot;
  instrument: Instrument;
  horizon: Horizon;
  sessionRanges: ReturnType<typeof visibleSessionRanges>;
  chartRows: Signal[];
  historical: boolean;
  theme: "dark" | "light";
}) {
  return <>
    {chartRows.length > 0 && snapshot.regularComparisons && (
      <SessionReturns charts={chartRows} comparisons={snapshot.regularComparisons}
        signals={snapshot.signals} session={datedYear(chartRows[0].metrics[0].date)} />
    )}
    {chartRows.length>0 && <RegularChartTable rows={chartRows} session={datedYear(chartRows[0].metrics[0].date)}/>}
    {horizon === "daily" && <PreopenBreakdown rows={snapshot.preopenHours} instrument={instrument} />}
    {horizon === "daily" && <MorningComparison rows={snapshot.matchedHours} instrument={instrument} />}
    {horizon === "daily" && <PriorHours signals={snapshot.signals} instrument={instrument} />}
    {sessionRanges.length > 0 && (
      <div className={styles.marketContext}>
        <strong>Close within the regular-session range</strong>
        <ul>{sessionRanges.map(row => {
          const source = sessionRangeSource(row);
          return (
            <li key={row.fund}>
              {row.fund} · {["lowest fifth", "second fifth", "middle fifth", "fourth fifth", "highest fifth"][row.closeFifth - 1]} · {datedYear(row.observedAt)}
              {row.source && <> · <a href={source.url}>{source.name}</a></>}
            </li>
          );
        })}</ul>
        {snapshot.regularSessionRanges?.method === RANGE_POLICY
          ? <a href={snapshot.regularSessionRanges.url}>{snapshot.regularSessionRanges.attribution}</a>
          : <small>Regular-session calculations by The Daily Consensus.</small>}
      </div>
    )}
    <MorningMarket
      instrument={instrument}
      horizon={horizon}
      theme={theme}
      historical={historical}
    />
  </>;
}
