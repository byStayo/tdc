"use client";

import { INTERNATIONAL_FUNDS, INTERNATIONAL_TREND } from "@/lib/consensus/international-identity";
import { technicalPage } from "@/lib/consensus/etfiq-technical-panel";
import FilingSubjects from "./FilingEvents";
import { isDisclosureCount, type DisclosureFund } from "@/lib/consensus/fund-current-reports";
import ClosingMoves from "./ClosingMoves";
import ReaderChoice from "./ReaderChoice";
import ReaderInput, { ReaderSelect } from "./ReaderInput";
import PublicationFooter from "@/components/PublicationFooter";
import { isCftcPosition } from "@/lib/consensus/cftc-provenance";
import { useSearchParams } from "next/navigation";
import { issuedOutlook, type briefingPerformance, type briefingSummary, type DisplayEdition } from "@/lib/edition-display";
import { closingMoves, type ComparisonRow } from "@/lib/market-moves";
import { easternTime as time } from "@/lib/date-format";
import { useEdition } from "./useEdition";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, Coffee, ExternalLink, Globe2, History, Layers3, X } from "lucide-react";
import { earlyTradingRows, partialEarlyTrading } from "@/lib/consensus/early-trading-rows";
import { eventUpcoming, newYorkDate } from "@/lib/consensus/time";
import { effectiveStatus } from "@/lib/consensus/engine";
import { editionTiming } from "@/lib/consensus/edition-timing";
import type { FamilyDefinition } from "@/lib/consensus/types";
import { HORIZONS, INSTRUMENTS } from "@/lib/consensus/types";
import type { DailySettlementStatus } from "@/lib/consensus/outcome-coverage-audit";
import { type KibotResearch } from "@/lib/consensus/kibot-research";
import type { Family, HistoryEntry, Instrument, Signal, Snapshot } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import { HOUR_PREFIX } from "@/lib/consensus/prior-hour-labels";
import { CHART_PREFIX } from "@/lib/consensus/regular-chart-labels";
import { visibleSessionRanges } from "@/lib/consensus/regular-session-range";
import PublicationHeader from "./PublicationHeader";
import ResearchSection from "./ResearchSection";
import VoteMeter from "./VoteMeter";
import { SentiSenseNotice, includesSentiSense } from "./SentiSenseNotice";
import ManagerPositions from "./ManagerPositions";
import ReportedOptions from "./ReportedOptions";
import EarlyTrading, { DividendGap } from "./EarlyTrading";
import FuturesPositions from "./FuturesPositions";
import layout from "./MorningLayout.module.css";
import { signalMetricLabel } from "@/lib/display-format";
import { pct, number, date, datedYear, Sparkline, Divergence } from "./MorningDisplay";
import type { Experiments } from "./HistorySection";
import {
  sectionLoaders, DailyReadings, EventsSection, RatesSection, OffExchangeActivity, EtfFlows, EtfOrderActivity,
  PositioningSection, EarningsSection, PricesSection, RetailSection, OutlookSection,
} from "./MorningEvidence";

// Keep History in its own bundle. On a direct visit, Next preloads it with
// the rendered page so hydration never replaces the table with a loading row.
const HistorySection = dynamic(() => import("./HistorySection"));
const prepareHistory = () => { void import("./HistorySection").catch(() => {}); };

const visibleAttribution = new Set([
  "holding-adjusted-eps-spy", "holding-adjusted-eps-dia", "holding-adjusted-eps-iwm",
  "taiwan-semiconductor-relative", INTERNATIONAL_TREND,
  "nyfed-sce-stock-outlook", "nyfed-desk-year-end-policy-expectations", "nyfed-dealer-policy-revision", "japan-mof-equity-flows",
  "bls-payroll-revision-news", "nyfed-dealer-long-treasury-positions",
  "pmp-core-cpi-yoy", "pmp-fed-decision", "irish-household-us-listed-share",
]);

function Gauge({ score, abstain }: { score: number | null; abstain: boolean }) {
  const value = score ?? 0,
    angle = Math.PI * (1 - (value + 1) / 2),
    x = 150 + 104 * Math.cos(angle),
    y = 135 - 104 * Math.sin(angle);
  return (
    <svg
      viewBox="0 0 300 175"
      className={styles.gauge}
      role="img"
      aria-label={
        abstain
          ? "Trading call withheld. See the reasons below."
          : `Available-input balance ${score === null ? "unavailable" : number(value * 100, 0)} on a scale from -100 to 100. Heuristic directional lean.`
      }
    >
      <path
        d="M 30 135 A 120 120 0 0 1 270 135"
        fill="none"
        stroke="var(--border)"
        strokeWidth="14"
      />
      <path
        d="M 30 135 A 120 120 0 0 1 90 31"
        fill="none"
        stroke={abstain ? "var(--border)" : "var(--negative)"}
        strokeWidth="14"
      />
      <path
        d="M 210 31 A 120 120 0 0 1 270 135"
        fill="none"
        stroke={abstain ? "var(--border)" : "var(--positive)"}
        strokeWidth="14"
      />
      {!abstain && score !== null && (
        <>
          <line
            x1="150"
            y1="135"
            x2={x}
            y2={y}
            stroke="var(--text)"
            strokeWidth="2"
          />
          <circle cx="150" cy="135" r="5" fill="var(--text)" />
        </>
      )}
      <text x="150" y="104" textAnchor="middle" className={styles.gaugeValue}>
        {abstain || score === null
          ? "—"
          : `${score > 0 ? "+" : ""}${Math.round(score * 100)}`}
      </text>
      <text x="150" y="123" textAnchor="middle" className={styles.gaugeCaption}>
        {abstain ? "CALL WITHHELD" : "INPUT BALANCE"}
      </text>
      <text x="25" y="163" className={styles.gaugeCaption}>
        DEFENSIVE
      </text>
      <text x="275" y="163" textAnchor="end" className={styles.gaugeCaption}>
        SUPPORTIVE
      </text>
    </svg>
  );
}
function AdjustedEarningsTable({ evidence }: { evidence: NonNullable<Signal["issuerAdjusted"]> }) {
  const dollars = (cents: number) => "$" + (cents / 100).toFixed(2);
  const cik = {SPY: "884394", IWM: "1100663", DIA: "1041130"}[evidence.fund];
  const id = evidence.accession;
  const holdings = `https://www.sec.gov/Archives/edgar/data/${cik}/${id.replaceAll("-", "")}/${id}-index.htm`;
  return (
    <>
      <table className={`${styles.policyTable} ${styles.marginTable} ${styles.adjustedTable}`}>
        <caption>
          <a href={holdings} target="_blank" rel="noreferrer">
            {evidence.fund} weights on {datedYear(evidence.holdingsDate)}
          </a>
        </caption>
        <thead><tr>
          <th scope="col">Holding</th><th scope="col">Estimate</th><th scope="col">Adjusted</th><th scope="col">Gap</th>
        </tr></thead>
        <tbody>{evidence.results.map(row => {
          const difference = row.adjustedCents - row.estimateCents;
          return (
            <tr key={row.symbol}>
              <th scope="row">{row.name}<small>{(row.weightBp / 100).toFixed(2)}%</small></th>
              <td><a href={row.preview} target="_blank" rel="noreferrer"
                aria-label={`${row.name} ${row.quarter} estimate ${dollars(row.estimateCents)}, preview on ${datedYear(row.previewDate)}`}>
                {dollars(row.estimateCents)}<small>{date(row.previewDate)}</small></a></td>
              <td><a href={row.release} target="_blank" rel="noreferrer"
                aria-label={`${row.name} adjusted EPS ${dollars(row.adjustedCents)} for the quarter ended ${datedYear(row.periodEnd)}, filed ${datedYear(row.filed)}`}>
                {dollars(row.adjustedCents)}<small>{date(row.filed)}</small></a></td>
              <td>{difference > 0 ? "+" : ""}{difference}¢</td>
            </tr>
          );
        })}</tbody>
      </table>
      <p className={styles.finePrint}>GAAP earnings per share were{" "}
        {new Intl.ListFormat("en-US").format(evidence.results.map(r => dollars(r.gaapCents) + " for " + r.name))}.
        {" "}The gaps use adjusted earnings.</p>
      {evidence.fund === "IWM" && <p className={styles.finePrint}>
        Peoples explained its adjustments on the{" "}
        <a href={evidence.results[0].call} target="_blank" rel="noreferrer">earnings call</a>.
        {" "}The <a href={evidence.results[0].financials} target="_blank" rel="noreferrer">quarterly filing</a>{" "}
        confirms the GAAP result. The announcement dates differ, so we use the SEC filing time.
      </p>}
    </>
  );
}

function EarningsPerShareTables({ evidence }: { evidence: NonNullable<Signal["issuerEps"]> }) {
  return (["gaap", "nonGaap"] as const).map(basis => {
    const kind = basis === "gaap" ? "GAAP" : "Adjusted";
    return (
      <table className={`${styles.policyTable} ${styles.marginTable}`} key={basis}>
        <caption>{kind} earnings per share · 2026</caption>
        <thead><tr>
          <th scope="col">Quarter</th><th scope="col">Mean</th><th scope="col">Result</th><th scope="col">Gap</th>
        </tr></thead>
        <tbody>{evidence.quarters.map((row, i) => {
          const { inputs, meanCents, actualCents } = row[basis];
          const gap = actualCents - meanCents;
          return (
            <tr key={row.periodEnd}>
              <th scope="row">Q{i+1}<small>{inputs} inputs</small></th>
              <td><a href={row.survey} target="_blank" rel="noreferrer"
                aria-label={`Q${i+1} ${kind} mean ${meanCents} cents on ${datedYear(row.estimateDate)}`}>
                {meanCents}¢<small>{date(row.estimateDate)}</small></a></td>
              <td><a href={row.exhibit} target="_blank" rel="noreferrer"
                aria-label={`Q${i+1} ${kind} result ${actualCents} cents on ${datedYear(row.announced)}`}>
                {actualCents}¢<small>{date(row.announced)}</small></a></td>
              <td>{gap > 0 ? "+" : ""}{gap}¢</td>
            </tr>
          );
        })}</tbody>
      </table>
    );
  });
}

function EarningsMarginTable({ evidence }: { evidence: NonNullable<Signal["issuerMargin"]> }) {
  const quarter = ["first", "second", "third"];
  const percent = (tenths: number) => (tenths / 10).toFixed(1) + "%";
  return (
    <table className={`${styles.policyTable} ${styles.marginTable}`}>
      <caption>Tesla operating margin · 2026</caption>
      <thead><tr>
        <th scope="col">Quarter</th><th scope="col">Estimate</th><th scope="col">Filed</th><th scope="col">Gap</th>
      </tr></thead>
      <tbody>{evidence.quarters.map((row, i) => {
        const gap = 10 * (row.actualTenths - row.expectedTenths);
        const survey = `https://ir.tesla.com/press-release/earnings-consensus-${quarter[i]}-quarter-2026`;
        const filing = `https://www.sec.gov/Archives/edgar/data/1318605/${row.reported.accession.replaceAll("-", "")}/tsla-${row.periodEnd.replaceAll("-", "")}.htm`;
        return (
          <tr key={row.periodEnd}>
            <th scope="row">Q{i+1}<small>{row.contributors} inputs</small></th>
            <td><a href={survey} target="_blank" rel="noreferrer"
              aria-label={`Q${i+1} analyst estimate ${percent(row.expectedTenths)}, ${datedYear(row.estimateDate)}`}>
              {percent(row.expectedTenths)}<small>{date(row.estimateDate)}</small></a></td>
            <td><a href={filing} target="_blank" rel="noreferrer"
              aria-label={`Q${i+1} reported margin ${percent(row.actualTenths)}, filed ${datedYear(row.reported.filed)}`}>
              {percent(row.actualTenths)}<small>{date(row.reported.filed)}</small></a></td>
            <td>{gap > 0 ? "+" : ""}{gap}<small>bp</small></td>
          </tr>
        );
      })}</tbody>
    </table>
  );
}

function FedProjectionTable({ evidence, dealer }: {
  evidence: NonNullable<Signal["fedProjections"]>;
  dealer?: Signal;
}) {
  const releases = [evidence.previous, evidence.current];
  const labels = [
    ["Real GDP growth", "gdp"], ["Unemployment", "unemployment"],
    ["PCE inflation", "pce"], ["Core PCE", "core"], ["Fed funds rate", "funds"],
  ] as const;
  const rates = dealer?.dealerPolicy?.current;
  const rate = (value: number) => (value / 10).toFixed(1) + "%";
  return <>
    <table className={`${styles.policyTable} ${styles.marginTable} ${styles.projectionTable}`}>
      <caption>Median projections for {evidence.target}</caption>
      <thead><tr>
        <th scope="col">Measure</th>
        {releases.map(row =>
          <th scope="col" key={row.date}>
            <a href={`https://www.federalreserve.gov/monetarypolicy/fomcprojtabl${row.date.replaceAll("-", "")}.htm`}
              target="_blank" rel="noreferrer" aria-label={`Federal Reserve release, ${datedYear(row.date)}`}>
              {date(row.date)}<small>{row.date.slice(0,4)}</small>
            </a>
          </th>)}
        <th scope="col">Change<small>bp</small></th>
      </tr></thead>
      <tbody>{labels.map(([label,key]) => {
        const change = (evidence.current[key] - evidence.previous[key]) * 10;
        return <tr key={key}>
          <th scope="row">{label}</th>
          {releases.map(r => <td key={r.date}>{rate(r[key])}
            {key === "funds" && <small>{r.dots.reduce((n,point) => n + point[1],0)} dots</small>}</td>)}
          <td>{change > 0 ? "+" : ""}{change}</td>
        </tr>;
      })}</tbody>
    </table>
    {rates && dealer && rates.year === evidence.target &&
      <p className={styles.finePrint}>For the same year-end rate, the{" "}
        <a href={dealer.source.url} target="_blank" rel="noreferrer">New York Fed’s primary dealer survey</a>{" "}
        reported a median of {(rates.panels[1][1]/100).toFixed(2)}%. Responses closed {datedYear(rates.responsesDue)}.
        {" "}{dealer.source.attribution}</p>}
  </>;
}

function DealerRateTable({ evidence }: { evidence: NonNullable<Signal["dealerPolicy"]> }) {
  const surveys = [evidence.previous, evidence.current];
  const percent = (bp: number) => (bp / 100).toFixed(2) + "%";
  const rows = [
    ["Primary dealers", ...surveys.map(s => s.panels[1][3])],
    ["Dealer median", ...surveys.map(s => percent(s.panels[1][1]))],
    ["25th percentile", ...surveys.map(s => percent(s.panels[1][0]))],
    ["75th percentile", ...surveys.map(s => percent(s.panels[1][2]))],
    ["Nondealer median", ...surveys.map(s => percent(s.panels[2][1]))],
    ["Combined median", ...surveys.map(s => percent(s.panels[0][1]))],
    ["Total participants", ...surveys.map(s => s.panels[0][3])],
  ];
  return (
    <table className={styles.policyTable}>
      <caption>Policy rate estimates for Q4 {evidence.current.year}</caption>
      <thead><tr><th scope="col">Responses due</th>
        {surveys.map(s => <th key={s.responsesDue} scope="col">{datedYear(s.responsesDue)}</th>)}
      </tr></thead>
      <tbody>{rows.map(([label, prior, latest]) => (
        <tr key={label}><th scope="row">{label}</th><td>{prior}</td><td>{latest}</td></tr>
      ))}</tbody>
    </table>
  );
}

function matchesSource(signal: Signal, term: string) {
  return [signal.title,signal.shortLabel,signal.source.name]
    .some(text => text?.toLowerCase().includes(term));
}

function SourceDrawer({
  term,
  families,
  family,
  snapshot,
  instrument,
  now,
  onClose,
}: {
  term: string;
  families: FamilyDefinition[];
  family: Family | null;
  snapshot: Snapshot;
  instrument: Instrument;
  now: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (family && !dialog.current?.open) dialog.current?.showModal();
    if (!family && dialog.current?.open) dialog.current?.close();
  }, [family]);
  const definition = families.find((item) => item.id === family);
  const tapeDate = newYorkDate(snapshot.cutoff);
  const partial = family === "premarket" ? partialEarlyTrading(snapshot.signals, tapeDate, instrument) : null;
  return (
    <dialog
      ref={dialog}
      className={styles.drawer}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      aria-labelledby="source-drawer-title"
    >
      <div className={styles.drawerHead}>
        <div>
          <span className={styles.eyebrow}>FOLLOW THE EVIDENCE</span>
          <h2 id="source-drawer-title">{definition?.label}</h2>
        </div>
        <button
          className={styles.iconButton}
          onClick={onClose}
          aria-label="Close source details"
        >
          <X size={21} />
        </button>
      </div>
      <p className={styles.muted}>
        {definition?.detail}. Dates refer to the actual observation, not when
        you opened this page.
      </p>
      {(partial || snapshot.signals.some(s => s.family === family && s.instruments.includes(instrument) &&
        includesSentiSense(s.source))) && <SentiSenseNotice className={styles.panelSubtitle} />}
      {partial && (
        <article className={styles.sourceItem}>
          <div className={styles.cardTop}>
            <h3>Individual ETF readings</h3>
            <span className={styles.status}>
              {partial.rows.some(r => effectiveStatus(r.row, now) === "stale") ? "As published" : "Partial"}
            </span>
          </div>
          <EarlyTrading panel={partial} date={tapeDate} distributions={snapshot.morningDistributions} />
          <p className={styles.finePrint}>{partial.rows[0].row.source.attribution}</p>
          <details>
            <summary>Sources and timing</summary>
            <p>Observed {datedYear(tapeDate)}. Each fund uses its own first and last
              reported five-minute intervals. Trading after 7 a.m. and the opening auction are excluded.</p>
            <a href="https://sentisense.ai/docs/api/stocks/#get-chart" target="_blank" rel="noopener noreferrer">
              SentiSense intraday charts <ExternalLink size={13} aria-hidden />
            </a>
            <a href="https://getmarkethistory.com/docs/bars/" target="_blank" rel="noopener noreferrer">
              Previous closing price methodology <ExternalLink size={13} aria-hidden />
            </a>
          </details>
        </article>
      )}
      {snapshot.signals
        .filter(
          (signal) =>
            signal.family === family && signal.instruments.includes(instrument),
        )
        .sort((a,b) => term ? Number(matchesSource(b,term))-Number(matchesSource(a,term)) : 0)
        .map((signal) => {
          const firstVerified = signal.id === "nyfed-dealer-long-treasury-positions"
            ? signal.source.vintageAt
            : signal.blsPayrollNews?.firstVerifiedAt;
          return (
          <article className={styles.sourceItem} key={signal.id}>
            <div className={styles.cardTop}>
              <h3>{signal.title}</h3>
              <span className={styles.status}>
                {effectiveStatus(signal, now).replace("_", " ")}
              </span>
            </div>
            <p>{signal.summary}</p>
            {snapshot.morningDistributions?.map(reading => signal.id === "morning-tape-" + reading.fund
              ? <DividendGap key={reading.fund} reading={reading}/> : null)}
            {signal.status === "available" && visibleAttribution.has(signal.id) && (
              <p className={styles.finePrint}>{signal.source.attribution}</p>
            )}
            {signal.collectionNote && (
              <p className={styles.finePrint}>{signal.collectionNote}</p>
            )}
            {signal.series.length > 1 && !signal.issuerMargin && !signal.issuerEps && !signal.issuerAdjusted && (
              <Sparkline
                series={signal.series}
                label={signal.title}
                large
                stepped={signal.source.frequency === "daily policy level"}
              />
            )}
            {signal.id === "morning-tape-MARKET" ?
              <EarlyTrading panel={earlyTradingRows(snapshot.signals, signal.metrics[0].date)} date={signal.metrics[0].date}
                distributions={snapshot.morningDistributions} /> :
             signal.futuresAccounts ? <FuturesPositions panel={signal.futuresAccounts} market={signal.title.split(" · ")[0]} /> :
             signal.fundOptionReports ? <ReportedOptions reports={signal.fundOptionReports} instrument={instrument}/> :
             signal.managerFunds ? <ManagerPositions panel={signal.managerFunds} instrument={instrument} /> :
             signal.issuerAdjusted ? <AdjustedEarningsTable evidence={signal.issuerAdjusted} /> :
             signal.issuerEps ? <EarningsPerShareTables evidence={signal.issuerEps} /> :
             signal.issuerMargin ? <EarningsMarginTable evidence={signal.issuerMargin} /> :
             signal.fedProjections ? <FedProjectionTable evidence={signal.fedProjections}
               dealer={snapshot.signals.find(s => s.dealerPolicy && s.instruments.includes(instrument) && effectiveStatus(s,now)==="available")} /> :
             signal.dealerPolicy ? <DealerRateTable evidence={signal.dealerPolicy} /> : !!signal.metrics.length && (
              <dl className={styles.sourceFacts}>
                {signal.metrics.map((metric, i) => (
                  <div key={metric.label + metric.date + i}>
                    <dt>{signal.id === INTERNATIONAL_TREND && INTERNATIONAL_FUNDS[i]
                      ? <a className={styles.regionalLink} href={technicalPage(INTERNATIONAL_FUNDS[i])}
                          target="_blank" rel="noopener noreferrer">{metric.label}<ExternalLink aria-hidden size={12}/></a>
                      : metric.label}</dt>
                    <dd>
                      {signalMetricLabel(metric, signal.family)} ·{" "}
                      {datedYear(metric.date)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {snapshot.filingEvents && isDisclosureCount(signal) &&
              <FilingSubjects panel={snapshot.filingEvents} fund={signal.instruments[0] as DisclosureFund}/>}
            <dl className={styles.sourceFacts}>
              <div>
                <dt>{signal.issuerAdjusted ? "Latest quarter end" : "Observed"}</dt>
                <dd>
                  {signal.source.observedAt
                    ? datedYear(signal.source.observedAt) + (signal.eventOdds?.method === "pmp-core-price-v1"
                      ? " · " + time(signal.source.observedAt) + " ET" : "")
                    : "No observation"}
                </dd>
              </div>
              <div>
                <dt>Cadence</dt>
                <dd>{signal.source.frequency}</dd>
              </div>
              <div>
                <dt>Collected</dt>
                <dd>
                  {date(signal.source.retrievedAt)} ·{" "}
                  {time(signal.source.retrievedAt)} ET
                </dd>
              </div>
              <div>
                <dt>{signal.issuerAdjusted ? "Latest filing" : signal.source.releasedAt && isCftcPosition(signal.id) ? "CFTC table row created" : "Released"}</dt>
                <dd>
                  {signal.source.releasedAt
                    ? signal.source.releasedAt.length === 10
                      ? `${datedYear(signal.source.releasedAt)} · time not supplied`
                      : `${datedYear(signal.source.releasedAt)} · ${time(signal.source.releasedAt)} ET`
                    : "Not supplied by source"}
                </dd>
              </div>
              {signal.eventOdds?.method === "pmp-core-price-v1" && (
                <div>
                  <dt>Scheduled CPI release</dt>
                  <dd>{datedYear(signal.eventOdds.anchor.nextRelease)} · {time(signal.eventOdds.anchor.nextRelease)} ET</dd>
                </div>
              )}
              {firstVerified && (
                <div>
                  <dt>First verified by The Daily Consensus</dt>
                  <dd>{datedYear(firstVerified)} · {time(firstVerified)} ET</dd>
                </div>
              )}
              {!firstVerified && signal.source.vintageAt && (!isCftcPosition(signal.id) || signal.source.vintageAt !== signal.source.releasedAt) && (
                <div>
                  <dt>{signal.treasuryAuction ? "Treasury result file updated" : isCftcPosition(signal.id) ? "CFTC table row updated" : "Provider vintage"}</dt>
                  <dd>{datedYear(signal.source.vintageAt)}{(signal.treasuryAuction || isCftcPosition(signal.id)) && ` · ${time(signal.source.vintageAt)} ET`}</dd>
                </div>
              )}
              {signal.source.approvedAt && (
                <div>
                  <dt>Source approved</dt>
                  <dd>{datedYear(signal.source.approvedAt)} · {time(signal.source.approvedAt)} ET</dd>
                </div>
              )}
            </dl>
            <details>
              <summary>Calculation & limitations</summary>
              <p>{signal.methodology}</p>
              <p>{signal.limitation}</p>
              {signal.issuerAdjusted && signal.issuerAdjusted.fund !== "IWM" && <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
                Creative Commons Attribution 4.0
              </a>}
              {(signal.status !== "available" || !visibleAttribution.has(signal.id)) && <p>{signal.source.attribution}</p>}
              {signal.eventOdds ? (
                <>
                  <p>The Daily Consensus selected these observations and converted them to percentages.</p>
                  <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
                    Creative Commons Attribution 4.0
                  </a>
                  <a href={signal.eventOdds.method === "pmp-core-price-v1"
                    ? signal.eventOdds.anchor.source.url
                    : "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"}
                    target="_blank" rel="noopener noreferrer">
                    {signal.eventOdds.method === "pmp-core-price-v1" ? "Original BLS release" : "Federal Reserve meeting calendar"}
                  </a>
                </>
              ) : signal.id === "irish-household-us-listed-share" ? (
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
                  Creative Commons Attribution 4.0
                </a>
              ) : <p>{signal.source.usage}</p>}
              {signal.id === "tlt-regular-momentum" && (
                <a href="https://sentisense.ai/docs/api/stocks/#get-chart" target="_blank" rel="noopener noreferrer">
                  Independent intraday comparison
                </a>
              )}
              {signal.id.startsWith("morning-tape-") && (
                <a href="https://getmarkethistory.com/docs/bars/" target="_blank" rel="noopener noreferrer">
                  Previous closing price methodology
                </a>
              )}
              {signal.dealerPolicy && <>
                <p>First verified {datedYear(signal.dealerPolicy.firstVerifiedAt)} at {time(signal.dealerPolicy.firstVerifiedAt)} ET</p>
                {signal.dealerPolicy.documents.map(({url}, i) => (
                  <a key={url} href={url} target="_blank" rel="noopener noreferrer">
                    {datedYear((i < 2 ? signal.dealerPolicy!.current : signal.dealerPolicy!.previous).posted)}
                    {" · "}{i % 2 ? "Panel data (XLSX)" : "Published report (PDF)"}
                    <ExternalLink size={13} aria-hidden />
                  </a>
                ))}
                <a href="https://www.newyorkfed.org/privacy/termsofuse" target="_blank" rel="noopener noreferrer">
                  New York Fed terms of use
                </a>
              </>}
              {signal.id === "policy-boe-bank" && (
                <a
                  href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open Government Licence v3.0
                </a>
              )}
            </details>
            <a
              href={signal.source.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {signal.source.name === "Not connected"
                ? "Source requirements"
                : `Open ${signal.source.name}`}{" "}
              <ExternalLink size={13} />
            </a>
          </article>
          );
        })}
    </dialog>
  );
}

export default function MorningBoard({
  initial,
  families,
  details,
  history,
  performance,
  dailySettlements = [],
  experiments,
  kibotResearch,
  communityEnabled = false,
}: {
  initial: ReturnType<typeof briefingSummary>;
  families: FamilyDefinition[];
  details: DisplayEdition | null;
  history: HistoryEntry[];
  performance: ReturnType<typeof briefingPerformance>;
  dailySettlements?: DailySettlementStatus[];
  experiments: Experiments;
  kibotResearch: KibotResearch | null;
  communityEnabled?: boolean;
}) {
  const { snapshot, loadSources, failed, loading, historyError, chooseIssue } = useEdition(initial.id, history, details);
  // A native disclosure can already be open when React wires up onToggle.
  const readOpenSources = useCallback((section: HTMLDetailsElement | null) => {
    if (section?.open) void loadSources();
  }, [loadSources]);
  const edition = snapshot ?? initial;
  const signals = snapshot?.signals ?? [];
  const moves = useMemo<ComparisonRow[]>(() => snapshot && snapshot.id !== initial.id
    ? closingMoves(snapshot) : initial.moves, [snapshot, initial.id, initial.moves]);
  const [family, setFamily] = useState<Family | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const query = useSearchParams();
  const instrument = INSTRUMENTS.find(value => value === query.get("scope")) ?? "MARKET";
  const horizon = HORIZONS.find(value => value === query.get("horizon")) ?? "daily";
  const tab = (["morning", "signals", "history"] as const).find(value => value === query.get("view")) ?? "morning";
  const filter = (["voting", "context", "missing"] as const).find(value => value === query.get("group")) ?? "all";
  const [signalQuery,setSignalQuery] = useState("");
  const hourly = !!moves[0]?.hourly;
  const period = hourly ? (query.get("hour")==="4"?0:query.get("hour")==="5"?1:2)
    : query.get("days")==="20"?2:query.get("days")==="5"?1:0;
  function selectView(key: "scope" | "horizon" | "view" | "days" | "hour" | "group", value: string, group: typeof filter = "all") {
    const url = new URL(window.location.href);
    if (value === { scope: "MARKET", horizon: "daily", view: "morning", days: "1", hour: "6", group: "all" }[key]) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
    if (key === "view") {
      if (url.hash.startsWith("#history-")) url.hash = "";
      if (group === "all") url.searchParams.delete("group");
      else url.searchParams.set("group", group);
    }
    if (key==="view" && url.href!==window.location.href) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }
  function setTab(view: typeof tab, group: typeof filter = "all") {
    setSignalQuery(""); selectView("view",view,group);
  }
  function showSignals(group:typeof filter="all") {
    setTab("signals",group);
    requestAnimationFrame(()=>{document.getElementById("signals-tab")?.focus();window.scrollTo(0,0)});
  }
  const [now, setNow] = useState(initial.issuedAt);
  useEffect(() => {
    if (tab === "signals") void loadSources();
  }, [tab, loadSources]);
  const sourceStatus = failed
    ? <div className={layout.sourceStatus} role="alert">
        Couldn’t load and verify the sources.
        <button type="button" onClick={loadSources}>Try again</button>
      </div>
    : <p className={layout.sourceStatus} role="status">Loading sources…</p>;
  const revealEvidence = useCallback((section:keyof typeof sectionLoaders) => {
    // Start both requests together, but let Suspense own the component load.
    void sectionLoaders[section]().catch(()=>{});
    void loadSources();
  }, [loadSources]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [showAllEditions, setShowAllEditions] = useState(false);
  useEffect(() => {
    setNow(new Date().toISOString());
    setTheme(
      document.documentElement.dataset.theme === "light" ? "light" : "dark",
    );
    const timer = setInterval(() => setNow(new Date().toISOString()), 60000);
    return () => clearInterval(timer);
  }, []);
  const historical = edition.id !== initial.id,
    reference = historical ? edition.cutoff : now;
  async function returnToLatest() {
    if (await chooseIssue(initial.id)) {
      headingRef.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }
  const disclosure = {
    onExpand: revealEvidence,
    fallback: sourceStatus,
    onLatest: historical ? returnToLatest : undefined,
  };
  const wholesale = signals.find(s=>s.id==="hrtf-market-orders");
  const sessionRanges = visibleSessionRanges(snapshot?.regularSessionRanges, instrument, horizon, reference);
  const chartRows = horizon === "daily" ? signals.filter(s =>
    s.id.startsWith(CHART_PREFIX) && (instrument === "MARKET" || s.instruments.includes(instrument)) &&
    effectiveStatus(s, reference) === "available") : [];
  const priorHours = horizon === "daily" && signals.some(s => s.id.startsWith(HOUR_PREFIX) &&
    (instrument === "MARKET" || s.instruments.includes(instrument)));
  const consensus = issuedOutlook(edition, instrument, horizon);
  const current = signals.filter((signal) =>
      signal.instruments.includes(instrument),
    );
  const available = current.filter(
    (signal) => effectiveStatus(signal, reference) === "available",
  );
  const householdEquity = current.find(signal => signal.householdEquity && signal.series.length && signal.source.releasedAt);
  const agedSincePublication = historical
    ? 0
    : current.filter(
        (signal) =>
          effectiveStatus(signal, edition.cutoff) === "available" &&
          effectiveStatus(signal, reference) !== "available",
      ).length;
  const leaders = [...consensus.families]
    .filter((item) => item.score !== null)
    .sort((a, b) => Math.abs(b.score!) - Math.abs(a.score!))
    .slice(0, 5);
  const timing = snapshot ? editionTiming(snapshot, history) : initial.timing;
  const scheduled = (snapshot?.catalysts ?? [])
    .filter(
      (item) =>
        item.kind !== "release" &&
        eventUpcoming(item.at, reference, 70, item.dateZone),
    )
    .sort((a, b) => a.at.localeCompare(b.at));
  const nextEvent = snapshot ? scheduled[0] : initial.events
    .filter(item => eventUpcoming(item.at, reference, 70, item.dateZone))
    .sort((a, b) => a.at.localeCompare(b.at))[0];
  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem("tdc-theme", next);
    } catch {
      /* Theme still works for this visit. */
    }
  }
  const votingFamilies = consensus.families.filter(
    (item) => item.score !== null,
  ).length;
  const groups = [
    ["all","All",consensus.families.length], ["voting","Voting",votingFamilies],
    ["context","Context",consensus.families.filter(r=>r.score===null && r.available>0).length],
    ["missing","Unavailable",consensus.families.filter(r=>r.score===null && !r.available).length],
  ] as const;
  const signalTerm = signalQuery.trim().toLowerCase();
  const visibleFamilies = (tab === "signals" ? families : []).flatMap(definition=>{
    const reading = consensus.families.find(row=>row.id===definition.id);
    if (!reading) return [];
    const group = reading.score!==null?"voting":reading.available>0?"context":"missing";
    if (filter!=="all" && group!==filter) return [];
    const members = current.filter(signal=>signal.family===definition.id);
    const match = signalTerm ? members.find(signal=>matchesSource(signal,signalTerm)) : undefined;
    if (signalTerm && !match && !definition.label.toLowerCase().includes(signalTerm)) return [];
    const available = members.filter(signal=>effectiveStatus(signal,reference)==="available");
    const example = match ?? available.find(signal=>signal.series.length>1) ?? available[0];
    return [{definition, reading, example, rank:group==="voting"?0:group==="context"?1:2}];
  }).sort((a,b)=>a.rank-b.rank);
  const periods = <div className={layout.horizons} role="group" aria-label="Context window">
    {HORIZONS.map(value=><ReaderChoice key={value} aria-pressed={horizon===value}
      onClick={()=>selectView("horizon",value)}>{value}</ReaderChoice>)}
  </div>;
  function revealSources(event: React.ToggleEvent<HTMLDetailsElement>) {
    if (event.currentTarget.open) void loadSources();
  }
  const overview = (
    <section className={layout.outlook} aria-label="Consensus overview">
      <div className={layout.outlookHeader}>
        <strong>{instrument==="MARKET"?"Market":instrument} outlook</strong>{tab==="morning"&&periods}
      </div>
      <div className={layout.verdictLine}>
        <div aria-live="polite">
          <h2>{consensus.abstain ? "No "+horizon+" forecast" : consensus.label}</h2>
          <VoteMeter view={consensus}/>
        </div>
        {tab==="morning" && <ReaderChoice onClick={()=>showSignals(votingFamilies ? "voting" : "all")}>{votingFamilies ? "See what counted" : "Explore signals"} <ArrowRight size={17} aria-hidden="true"/></ReaderChoice>}
      </div>
      <details suppressHydrationWarning ref={readOpenSources} className={layout.consensusDetails} onToggle={revealSources}>
        <summary>
          {consensus.abstain
            ? "Why there’s no forecast"
            : "How the signals combine"}
          <ChevronRight size={16} aria-hidden="true" />
        </summary>
        <div className={layout.consensusDetailsBody}>
          <div>
            <h3>
              {consensus.abstain ? "What is still missing" : "Methodology"}
            </h3>
            <p>Data covered {number(consensus.coverage * 100, 1)}% of expected inputs.
              {consensus.directionalCoverage!==undefined && " "+pct(consensus.directionalCoverage)+" of groups could cast a vote."}</p>
            {agedSincePublication>0 && <p>{agedSincePublication} {agedSincePublication===1?"observation has":"observations have"} since expired. The published outlook is unchanged.</p>}
            {consensus.abstain && (
              <ul>
                {consensus.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}
            <p>
              Equal family weights. Correlated indicators share a vote. These
              are declared rules, not learned accuracy.
            </p>
            {!historical && <><a className={layout.inspectLink} href={"/roadmap?scope="+instrument+"&horizon="+horizon}>Track signal groups →</a>{" · "}<a className={layout.inspectLink} href="/research/connections.html">All sources</a></>}
          </div>
          <div className={layout.partialInputs}>
            <h3>
              {consensus.abstain
                ? "Groups that voted"
                : "What is pulling the balance"}
            </h3>
            {!snapshot && sourceStatus}
            {leaders.map((item) => (
              <button key={item.id} disabled={!snapshot} onClick={() => setFamily(item.id)}>
                <span>{item.label}</span>
                <Divergence value={item.score} muted={consensus.abstain} />
                <strong>
                  {item.score! > 0 ? "+" : ""}
                  {Math.round(item.score! * 100)}
                </strong>
              </button>
            ))}
            <p>
              {consensus.bullish} supportive · {consensus.bearish} defensive ·{" "}
              {consensus.neutral} balanced. {pct(consensus.agreement)} agreement
              among directional families; not a probability of profit.
            </p>
          </div>
          {!consensus.abstain && (
            <Gauge score={consensus.score} abstain={false} />
          )}
        </div>
      </details>
    </section>
  );
  return (
    <div className={styles.board}>
      <a href="#morning-main" className={styles.skip}>
        Skip to market overview
      </a>
      <PublicationHeader active="morning" theme={theme} onToggleTheme={toggleTheme} />
      <main id="morning-main" className={layout.main} tabIndex={-1}>
        <div className={layout.topline}>
          <h1 ref={headingRef} tabIndex={-1}>{historical?"Saved edition":"Market briefing"}</h1>
          <details suppressHydrationWarning ref={readOpenSources} className={layout.stamp} key={edition.id} onToggle={revealSources}>
            <summary><time dateTime={edition.issuedAt}>{historical?datedYear(edition.issuedAt):date(edition.issuedAt)} · {time(edition.issuedAt)} ET</time><ChevronRight size={14}/></summary>
            <div>
              <strong>Issued {datedYear(edition.issuedAt)}</strong>
              <span>{timing.methodologyReissue?"Methodology reissue · ":""}{timing.ruleLabel}</span>
              {timing.latestSourceCheck && <span>Last source check {date(timing.latestSourceCheck)} · {time(timing.latestSourceCheck)} ET</span>}
              {snapshot ? <span>{available.length} current inputs · {current.length} tracked for this view</span> : sourceStatus}
              <ReaderChoice onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");setTab("history");document.getElementById("history-tab")?.focus()}}>Browse editions →</ReaderChoice>
            </div>
          </details>
        <div
          className={layout.tabs}
          role="tablist"
          aria-label="Morning sections"
        >
          {(
            [
              { id: "morning", name: "Overview", icon: Coffee },
              { id: "signals", name: "Every signal", icon: Layers3 },
              { id: "history", name: "History", icon: History },
            ] as const
          ).map((item) => (
            <ReaderChoice
              key={item.id}
              role="tab"
              aria-label={item.id==="history"?"History & learning":item.name}
              aria-selected={tab === item.id}
              aria-controls={`${item.id}-panel`}
              id={`${item.id}-tab`}
              tabIndex={tab === item.id ? 0 : -1}
              onPointerEnter={item.id === "history" ? prepareHistory : undefined}
              onFocus={item.id === "history" ? prepareHistory : undefined}
              onKeyDown={(event) => {
                const order = ["morning", "signals", "history"] as const;
                const currentIndex = order.indexOf(tab);
                const nextIndex =
                  event.key === "ArrowRight"
                    ? (currentIndex + 1) % 3
                    : event.key === "ArrowLeft"
                      ? (currentIndex + 2) % 3
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? 2
                          : null;
                if (nextIndex !== null) {
                  event.preventDefault();
                  setTab(order[nextIndex]);
                  document.getElementById(`${order[nextIndex]}-tab`)?.focus();
                }
              }}
              onClick={() => setTab(item.id)}
            >
              <item.icon size={15} />
              {item.name}
            </ReaderChoice>
          ))}
        </div>
        </div>
        {historical && <div className={layout.historyBanner} role="status">
          <div><strong>Viewing an as-issued edition</strong><span>{datedYear(edition.issuedAt)} · {time(edition.issuedAt)} ET. Observations and verdicts are preserved as published.</span></div>
          <button onClick={returnToLatest}>Return to latest <ArrowRight size={15} aria-hidden="true" /></button>
        </div>}
        {tab !== "morning" && (
        <div className={layout.toolbar}>
          <div
            className={layout.instruments}
            role="group"
            aria-label="Instrument"
          >
            {INSTRUMENTS.map((symbol) => (
              <ReaderChoice
                key={symbol}
                aria-pressed={instrument === symbol}
                onClick={() => selectView("scope", symbol)}
              >
                {symbol === "MARKET" ? <Globe2 size={14} /> : null}
                {symbol === "MARKET" ? "All markets" : symbol}
              </ReaderChoice>
            ))}
          </div>
          {tab==="history" && periods}
        </div>)}
        <div
          role="tabpanel"
          id="morning-panel"
          aria-labelledby="morning-tab"
          hidden={tab !== "morning"}
          tabIndex={0}
        >
          {tab === "morning" && (
            <>
              <ClosingMoves rows={moves} historical={historical} instrument={instrument} period={period}
                setPeriod={index=>hourly ? selectView("hour",String(4+index)) : selectView("days",["1","5","20"][index])} select={symbol=>selectView("scope",symbol)}/>
              {overview}
              <h2 className={layout.moreTitle}>Explore the evidence</h2>
              {!historical && horizon === "daily" && (
                <ResearchSection {...disclosure} number="01" title="Daily readings" description="Market direction across all 15 groups">
                  {snapshot && <DailyReadings snapshot={snapshot} instrument={instrument}/>}
                </ResearchSection>
              )}
              <ResearchSection {...disclosure} number="02" title="Events and headlines" description={nextEvent ? "Next · "+nextEvent.title : "Economic calendar and reviewed news"}>
                {snapshot && <EventsSection snapshot={snapshot} instrument={instrument} reference={reference}
                  scheduled={scheduled} available={available} setFamily={setFamily}/>}
              </ResearchSection>
              <ResearchSection {...disclosure} number="03" title="Rates, liquidity and currencies" description="Treasury yields, dollar exchange rates and global markets">
                {snapshot && <RatesSection snapshot={snapshot} current={current} reference={reference} setFamily={setFamily}/>}
              </ResearchSection>
              <ResearchSection {...disclosure} number="04" title="ETF flows and trading" description="Money moving in and out of funds, orders and off-exchange trades">
                {snapshot && <>
                  <OffExchangeActivity review={snapshot.review} instrument={instrument} historical={historical}
                    sample={wholesale} mix={snapshot.signals.find(s=>s.id==="sec-market-order-size")} stale={!!wholesale && effectiveStatus(wholesale,reference)!=="available"} />
                  <EtfFlows signals={snapshot.signals} instrument={instrument} reference={reference} />
                  <EtfOrderActivity signals={snapshot.signals} instrument={instrument} reference={reference} />
                </>}
              </ResearchSection>
              <ResearchSection {...disclosure}
                number="05"
                title="Policy, positioning & capital"
                description="Central banks · institutional filings · liquidity flows"
              >
                {snapshot && <PositioningSection snapshot={snapshot} current={current} available={available}
                  instrument={instrument} reference={reference} setFamily={setFamily}/>}
              </ResearchSection>
              <ResearchSection {...disclosure}
                number="06"
                title="News & company earnings"
                description="The news sample · reported results · management outlook"
              >
                {snapshot && <EarningsSection snapshot={snapshot} instrument={instrument} current={current} reference={reference} setFamily={setFamily}/>}
              </ResearchSection>
              <ResearchSection {...disclosure}
                number="07"
                title="Price chart & technicals"
                description={!snapshot ? "Price charts, volatility and session returns" : chartRows.length ? "First hour, volatility and 20-session returns" : priorHours ? "Prior session · before the open, first and last hour" : sessionRanges.length ? "Saved regular-session range" : "Current TradingView display · separate from saved consensus"}
              >
                {snapshot && <PricesSection snapshot={snapshot} instrument={instrument} horizon={horizon}
                  sessionRanges={sessionRanges} chartRows={chartRows} historical={historical} theme={theme}/>}
              </ResearchSection>
              <ResearchSection {...disclosure} number="08" title="Community & retail" description={historical ? (householdEquity ? "US household equity transactions" : "Retail sources at publication") : "X, Reddit, Bluesky and retail positioning"}>
                {snapshot && <RetailSection instrument={instrument} historical={historical} reference={reference} communityEnabled={communityEnabled}
                  current={current} householdEquity={householdEquity}/>}
              </ResearchSection>
              <ResearchSection {...disclosure} number="09" title="What could change the outlook?" description="Supportive and defensive conditions">
                {snapshot && <OutlookSection horizon={horizon} consensus={consensus}/>}
              </ResearchSection>
            </>
          )}
        </div>
        <section
          role="tabpanel"
          id="signals-panel"
          aria-labelledby="signals-tab"
          hidden={tab !== "signals"}
          tabIndex={0}
        >
          {tab === "signals" && (
            <>
              <div className={layout.filterBar}>
                <ReaderSelect aria-label="Signal group status" value={filter} onValue={value=>selectView("group",value)}>
                  {groups.map(([id,label,n])=><option key={id} value={id}>{label==="All"?"All signals":label} ({n})</option>)}
                </ReaderSelect>
                <ReaderSelect aria-label="Context window" value={horizon} onValue={value=>selectView("horizon",value)}>
                  {HORIZONS.map(value=><option key={value} value={value}>{value[0].toUpperCase()+value.slice(1)}</option>)}
                </ReaderSelect>
                <ReaderInput type="search" enterKeyHint="done" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing) event.currentTarget.blur()}} value={signalQuery} onValue={setSignalQuery} aria-label="Filter signals" placeholder="Find a signal or source"/>
              </div>
              {!snapshot && sourceStatus}
              <p className={layout.signalCount} role="status">
                {visibleFamilies.length ? `Showing ${visibleFamilies.length} of ${families.length} groups.` : "No matching groups."}
                {!!visibleFamilies.length && snapshot && " Select a group to see its sources."}
                {(filter!=="all"||signalQuery) && <button onClick={()=>{selectView("group","all");setSignalQuery("")}}>Clear filters</button>}</p>
              <div className={styles.signalGrid}>
                {visibleFamilies.map(({definition, reading, example}) => {
                  const score = reading.score;
                  const status = score === null
                    ? reading.available ? "Context only" : reading.status==="stale" ? "Out of date" : "Unavailable"
                    : score > .1 ? "Supportive" : score < -.1 ? "Defensive" : "Balanced";
                  return <div key={definition.id} className={styles.signalRow}>
                    <button className={styles.rowName} disabled={!snapshot} aria-label={`Inspect ${definition.label} inputs`}
                      aria-describedby={`reading-${definition.id} source-${definition.id}`}
                      onClick={()=>setFamily(definition.id)}>{definition.label}</button>
                    <span className={styles.rowChart}>
                      {example && example.series.length>1 && effectiveStatus(example,reference)==="available" &&
                        <Sparkline series={example.series} label={example.title}
                          color={score===null?"var(--text-muted)":score<-.1?"var(--negative)":"var(--accent)"}/>}
                    </span>
                    <span className={styles.rowStatus} id={"reading-"+definition.id} data-vote={score!==null}>
                      <strong>{status}</strong>
                      <small>{reading.available} of {reading.expected} current</small>
                    </span>
                    <span id={"source-"+definition.id} className={styles.rowSource}>{example?.title ?? definition.detail}
                      {example?.source.observedAt && " · "+date(example.source.observedAt)}</span>
                    <ChevronRight size={17} aria-hidden="true"/>
                  </div>;
                })}
              </div>
            </>
          )}
        </section>
        <section
          role="tabpanel"
          id="history-panel"
          aria-labelledby="history-tab"
          hidden={tab !== "history"}
          tabIndex={0}
        >
          {tab === "history" &&
            <HistorySection latestId={initial.id} history={history} performance={performance}
              dailySettlements={dailySettlements} experiments={experiments} kibotResearch={kibotResearch}
              loading={loading} historyError={historyError} chooseIssue={chooseIssue}
              edition={edition} instrument={instrument} horizon={horizon} historical={historical} timing={timing}
              showAllEditions={showAllEditions} setShowAllEditions={setShowAllEditions}
              openEdition={()=>{setTab("morning");headingRef.current?.focus({preventScroll:true});}} />
          }
        </section>
      </main>
      <PublicationFooter />
      {snapshot && <SourceDrawer
        families={families}
        term={tab === "signals" ? signalTerm : ""}
        family={family}
        snapshot={snapshot}
        instrument={instrument}
        now={reference}
        onClose={() => setFamily(null)}
      />}
    </div>
  );
}
