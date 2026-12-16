"use client";

import { effectiveStatus } from "@/lib/consensus/engine";
import type { Instrument, Signal } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import CommunityPanel, { CommunityLinks } from "./CommunityPanel";
import { number, date, datedYear } from "./MorningDisplay";
import FederalTransfers from "./FederalTransfers";
import RetailOutlook from "./RetailOutlook";

export default function RetailSection({ instrument, historical, reference, communityEnabled, current, householdEquity }: {
  instrument: Instrument;
  historical: boolean;
  reference: string;
  communityEnabled: boolean;
  current: Signal[];
  householdEquity: Signal | undefined;
}) {
  const federalTransfers = current.find(signal => signal.id === "frtib-us-stock-transfers" && signal.status === "available");
  const schwabRetail = current.find(signal => signal.schwabRetailFlows && signal.status === "available");
  return <>
    {householdEquity?.householdEquity && (
      <details className={styles.olderCapital}>
        <summary>Household and nonprofit equity transactions · {datedYear(householdEquity.series[0].date)}
          {effectiveStatus(householdEquity, reference) === "stale" ? " · stale" : ""}
        </summary>
        <p>The Fed estimated {householdEquity.series[0].value < 0 ? "net sales" : "net purchases"} of corporate equities at a seasonally adjusted annual rate of ${number(Math.abs(householdEquity.series[0].value), 1)} billion.</p>
        <p>The Fed estimates this sector by subtracting other sectors from the national total. It includes households, nonprofits, private-equity funds and personal trusts.</p>
        <a href={householdEquity.source.url}>Federal Reserve release, {datedYear(householdEquity.source.releasedAt!)}</a>
      </details>
    )}
    {!historical && <CommunityLinks instrument={instrument} review={false} />}
    <RetailOutlook historical={historical} />
    {schwabRetail?.schwabRetailFlows && (
      <details className={styles.olderCapital}>
        <summary>Schwab retail money fund · {datedYear(schwabRetail.source.observedAt!)}
          {effectiveStatus(schwabRetail, reference) === "stale" ? " · stale" : ""}
        </summary>
        <p>{schwabRetail.summary}</p>
        <p>{schwabRetail.limitation}</p>
        <a href={schwabRetail.source.url}>SEC filing of {datedYear(schwabRetail.schwabRetailFlows.filed)}</a>
      </details>
    )}
    {federalTransfers && <FederalTransfers signal={federalTransfers} now={reference} />}
    {communityEnabled && <CommunityPanel instrument={instrument} historical={historical} />}
  </>;
}
