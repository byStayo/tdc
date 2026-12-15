"use client";
import { RANGE_POLICY, sessionRangeSource, visibleSessionRanges } from "@/lib/consensus/regular-session-range";
import ClosingMoves from "./ClosingMoves";
import ReaderChoice from "./ReaderChoice";
import ReaderInput, { ReaderSelect } from "./ReaderInput";
import PublicationFooter from "@/components/PublicationFooter";
import { isCftcPosition } from "@/lib/consensus/cftc-provenance";

import { useSearchParams } from "next/navigation";
import type { briefingPerformance, briefingSummary, DisplayEdition } from "@/lib/edition-display";
import { closingMoves } from "@/lib/market-moves";
import { easternTime as time } from "@/lib/date-format";
import { useEdition } from "./useEdition";
import { lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Coffee,
  ExternalLink,
  Globe2,
  History,
  Info,
  Layers3,
  X,
} from "lucide-react";
import { earlyTradingRows, partialEarlyTrading } from "@/lib/consensus/early-trading-rows";
import { eventUpcoming, newYorkDate } from "@/lib/consensus/time";
import { BOC_SURVEY_ID } from "@/lib/consensus/boc-survey";
import { BOC_DECISION_RESEARCH } from "@/lib/consensus/boc-decision-study";
import { policyReadings } from "@/lib/consensus/policy";
import type { NewsPulse } from "@/lib/consensus/news";
import { effectiveStatus } from "@/lib/consensus/engine";
import { asIssuedConsensus } from "@/lib/consensus/as-issued";
import { performanceView } from "@/lib/consensus/performance-view";
import { editionTiming } from "@/lib/consensus/edition-timing";
import { FAMILIES } from "@/lib/consensus/registry";
import { HORIZONS, INSTRUMENTS } from "@/lib/consensus/types";
import type { DailySettlementStatus } from "@/lib/consensus/outcome-coverage-audit";
import { G17_MANUFACTURING_RESEARCH, IEM_ELECTION_RESEARCH, BLS_PAYROLL_RESEARCH, OFR_VOLATILITY_RESEARCH, OFR_GEOGRAPHIC_RESEARCH, KIBOT_DATED_RESEARCH, FOMC_EVE_RESEARCH, FT900_RESEARCH, QQQ_ISSUER_GUIDANCE_RESEARCH, SPY_CLOSE_LOCATION_RESEARCH,
  TIC_TREASURY_RESEARCH, SWVXX_FLOW_RESEARCH, VX_CURVE_RESEARCH, TAIL_RISK_RESEARCH, researchStudyFor, type FomcEveStudyRow, type KibotResearch } from "@/lib/consensus/kibot-research";
import { currentOptionActivity } from "@/lib/consensus/option-activity-clock";
import type {
  Catalyst,
  Family,
  HistoryEntry,
  Instrument,
  Point,
  Signal,
  Snapshot,
} from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import {CHART_PREFIX} from "@/lib/consensus/regular-chart-labels";
import PublicationHeader from "./PublicationHeader";
import ResearchSection from "./ResearchSection";
import VoteMeter from "./VoteMeter";
import { SentiSenseNotice, includesSentiSense } from "./SentiSenseNotice";
import { directionalPanel } from "@/lib/consensus/directional-panel";
import CommunityPanel, { CommunityLinks } from "./CommunityPanel";
import ManagerPositions from "./ManagerPositions";
import EarlyTrading from "./EarlyTrading";
import { combinedReportUrl } from "@/lib/consensus/option-report-url";
import FuturesPositions from "./FuturesPositions";
import EtfPriceChecks from "./EtfPriceChecks";
import layout from "./MorningLayout.module.css";
import { signalMetricLabel } from "@/lib/display-format";
import { taiwanDataCredit, taiwanReturnCredit, TAIWAN_DATED_NOTICE, TAIWAN_LICENSE_URL, TAIWAN_OPEN_DATA_NOTICE, TAIWAN_TRANSFORM_NOTICE } from "@/lib/consensus/taiwan-attribution";

const loadEvidence = () => import("./MorningEvidence");
const MorningMarket = lazy(() => loadEvidence().then(m => ({ default: m.MorningMarket })));
const OptionMovePanel = lazy(() => loadEvidence().then(m => ({ default: m.OptionMovePanel })));
const RegularChartTable = lazy(() => loadEvidence().then(m => ({ default: m.RegularChartTable })));
const SessionReturns = lazy(() => loadEvidence().then(m => ({ default: m.SessionReturns })));
const DirectionalPanel = lazy(() => loadEvidence().then(m => ({ default: m.DirectionalPanel })));
const OptionGroups = lazy(() => loadEvidence().then(m => ({ default: m.OptionGroups })));
const RetailOutlook = lazy(() => loadEvidence().then(m => ({ default: m.RetailOutlook })));
const GuidancePanel = lazy(() => loadEvidence().then(m => ({ default: m.GuidancePanel })));
const ReportedEpsComparison = lazy(() => loadEvidence().then(m => ({ default: m.ReportedEpsComparison })));
const EtfFlows = lazy(() => loadEvidence().then(m => ({ default: m.EtfFlows })));
const EtfOrderActivity = lazy(() => loadEvidence().then(m => ({ default: m.EtfOrderActivity })));
const FederalTransfers = lazy(() => loadEvidence().then(m => ({ default: m.FederalTransfers })));
const EuroPrivateEquity = lazy(() => loadEvidence().then(m => ({ default: m.EuroPrivateEquity })));
const PrivateCreditContext = lazy(() => loadEvidence().then(m => ({ default: m.PrivateCreditContext })));
const OffExchangeActivity = lazy(() => loadEvidence().then(m => ({ default: m.OffExchangeActivity })));
const InstitutionalHoldings = lazy(() => loadEvidence().then(m => ({ default: m.InstitutionalHoldings })));

const pct = (value: number | null) =>
  value === null ? "—" : `${Math.round(value * 100)}%`;
const number = (value: number, decimals = 2) =>
  value.toLocaleString("en-US", { maximumFractionDigits: decimals });
const visibleAttribution = new Set([
  "holding-adjusted-eps-spy", "holding-adjusted-eps-dia", "holding-adjusted-eps-iwm",
  "taiwan-semiconductor-relative",
  "nyfed-sce-stock-outlook", "nyfed-desk-year-end-policy-expectations", "nyfed-dealer-policy-revision", "japan-mof-equity-flows",
  "bls-payroll-revision-news", "nyfed-dealer-long-treasury-positions",
  "pmp-core-cpi-yoy", "pmp-fed-decision", "irish-household-us-listed-share",
]);
const date = (value: string) =>
  new Date(
    value.length === 10 ? `${value}T12:00:00Z` : value,
  ).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "America/New_York",
  });
const datedYear = (value: string) =>
  new Date(
    value.length === 10 ? `${value}T12:00:00Z` : value,
  ).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "America/New_York",
  });
interface Experiments {
  experiments: {
    id: string;
    instrument: string;
    horizon: string;
    testSamples?: number;
    candidateBrier?: number;
    baseRateBrier?: number;
    baselineBeaten: boolean;
  }[];
  source: { url: string };
  note: string;
}
const names: Record<Instrument, string> = {
  MARKET: "Market overview",
  SPY: "S&P 500",
  QQQ: "Nasdaq 100",
  IWM: "Small caps",
  DIA: "Dow 30",
  TLT: "Long Treasuries",
};
function Sparkline({
  series,
  color = "var(--accent)",
  label,
  large = false,
  stepped = false,
}: {
  series: Point[];
  color?: string;
  label: string;
  large?: boolean;
  stepped?: boolean;
}) {
  if (series.length < 2)
    return <div className={styles.noChart}>No observed series</div>;
  const data = series.slice(-60),
    min = Math.min(...data.map((point) => point.value)),
    max = Math.max(...data.map((point) => point.value)),
    spread = max - min || Math.max(Math.abs(max) * 0.01, 1),
    width = 300,
    height = large ? 130 : 64;
  const xy = data.map((point, i) => [
    (i / (data.length - 1)) * (width - 8) + 4,
    height - 10 - ((point.value - min) / spread) * (height - 20),
  ]);
  const points = xy
    .flatMap(([x, y], i) =>
      stepped && i > 0 ? [`${x},${xy[i - 1][1]}`, `${x},${y}`] : [`${x},${y}`],
    )
    .join(" ");
  return (
    <svg
      className={styles.sparkline}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${label}; ${datedYear(data[0].date)} to ${datedYear(data.at(-1)!.date)}; latest ${number(data.at(-1)!.value, 4)}`}
    >
      <path
        d={`M 4 ${height - 6} H ${width - 4}`}
        stroke="var(--border)"
        strokeDasharray="3 4"
      />
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
function ImpliedVolatility({ signals, instrument, reference, inspect }: {
  signals: Signal[]; instrument: Instrument; reference: string; inspect: () => void;
}) {
  const inputs = signals.filter(s => s.id.startsWith("market-history-iv-") &&
    (instrument === "MARKET" || s.instruments.includes(instrument)));
  const curve = inputs.find(s => s.id === "market-history-iv-spx-term");
  const rows = inputs.filter(s => s !== curve);
  if (!rows.length || !inputs.some(s=>s.status==="available")) return null;
  const bands = ["Lowest fifth", "Second fifth", "Middle fifth", "Fourth fifth", "Highest fifth"];
  return (
    <section className={styles.panel} aria-label="Implied volatility by benchmark">
      <div className={styles.panelHead}>
        <h3>Implied volatility</h3>
        <button onClick={inspect} aria-label="Inspect implied volatility sources"><ArrowUpRight size={18} /></button>
      </div>
      <p className={styles.panelSubtitle}>30-day option-implied volatility compared with each benchmark’s preceding 60 trading sessions</p>
      <dl className={styles.futuresOptionsRows}>
        {rows.map(s => {
          const symbol = s.instruments.find(scope => scope !== "MARKET");
          const status = effectiveStatus(s, reference);
          const point = s.series[0];
          return <div key={s.id}>
            <dt>{symbol}{symbol !== "TLT" && <span> · {s.title.replace(" implied volatility", "")}</span>}</dt>
            <dd>{point && (status === "available" || status === "stale")
              ? <><strong>{bands[point.value - 1]}</strong><span>{datedYear(point.date)}{status === "stale" ? " · Stale" : ""}</span></>
              : <span>Awaiting verified data</span>}</dd>
          </div>;
        })}
      </dl>
      {curve && effectiveStatus(curve, reference) === "available" && <p className={styles.finePrint}>{curve.summary}</p>}
    </section>
  );
}

function OptionProfileTable({ signals, instrument, reference }: { signals: Signal[]; instrument: Instrument; reference: string }) {
  const rows = signals.filter(signal => signal.id.startsWith("etf-option-profile-") &&
    (instrument === "MARKET" || signal.instruments.includes(instrument)));
  const source = rows[0]?.source;
  if (!source?.observedAt || rows.length !== (instrument === "MARKET" ? 5 : 1)) return null;
  const stale = rows.some(row => effectiveStatus(row, reference) !== "available");
  return (
    <section className={styles.panel} aria-label="ETF option comparisons">
      <div className={styles.panelHead}>
        <h3>Options across expirations</h3>
        <a href={source.url} target="_blank" rel="noopener noreferrer" aria-label="SentiSense options data">
          <ExternalLink size={16} aria-hidden="true" />
        </a>
      </div>
      <p className={styles.panelSubtitle}>
        {datedYear(source.observedAt)} · 1 is the lowest fifth of a fund’s recent range. 5 is the highest.{stale && " · Older observation"}
      </p>
      <table className={styles.profileRanks} aria-label="Option ranks against 60 sessions">
        <thead><tr>
          <th scope="col">ETF</th>
          <th scope="col">Put trading</th>
          <th scope="col">Put premium</th>
          <th scope="col">30 vs 90 days</th>
        </tr></thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              <th scope="row">{row.instruments[0]}</th>
              {row.metrics.map(({ label, value }) => (
                <td key={label}>
                  <span className={styles.profileRank}>
                    <span className={styles.rankMeter} aria-hidden="true">
                      {[1, 2, 3, 4, 5].map(band => <i key={band} data-selected={band === value} />)}
                    </span>
                    <strong>{value}</strong>
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <SentiSenseNotice className={styles.panelSubtitle} />
      <details className={styles.profileGuide}>
        <summary>How to read these ranks</summary>
        <p>Put trading compares the put share of volume with its share of open interest at the prior close.</p>
        <p>Put premium compares the implied volatility of similar puts and calls at 25 delta, relative to 30-day volatility. The last column compares 30-day with 90-day implied volatility.</p>
        <p>Each rank uses 60 sessions ending five sessions before the date shown. Volume includes both buyers and sellers. These ranks carry no vote.</p>
      </details>
    </section>
  );
}

function ListedOptions({ sample, instrument, reference }: { sample: NonNullable<Snapshot["optionActivity"]>; instrument: Instrument; reference: string }) {
  const rows = sample.rows.filter(row => instrument === "MARKET" || row.symbol === instrument);
  return (
    <section className={styles.panel} aria-label="Listed ETF options volume">
      <div className={styles.panelHead}>
        <h3>Listed ETF options volume</h3>
        <a href={sample.source} target="_blank" rel="noopener noreferrer" aria-label="Market History options data"><ExternalLink size={16} /></a>
      </div>
      <p className={styles.panelSubtitle}>Put share of traded contracts · {datedYear(sample.session)} · {datedYear(sample.expiry)} expiry{currentOptionActivity(sample.session, reference, sample.method) ? "" : " · Older observation"}</p>
      <dl className={styles.futuresOptionsRows}>
        {rows.map(row => <div key={row.symbol}>
          <dt>{row.symbol}</dt>
          <dd>{row.status === "observed" ? <strong>{row.putPercent}% puts</strong>
            : <span>{row.status === "unlisted" ? "Expiry absent from provider catalog" : "No verified sample"}</span>}</dd>
        </div>)}
      </dl>
      <p className={styles.finePrint}>Each fund samples one standard call and put at the same strike, selected using the previous session’s price. Market History supplies consolidated OPRA trade volume. Buyers and sellers both contribute to the total.</p>
    </section>
  );
}
function FuturesOptions({ signals, reference, onInspect }: { signals: Signal[]; reference: string; onInspect: () => void }) {
  const rows = signals.filter(signal => signal.id.startsWith("tff-options-"));
  if (!rows.length) return null;
  return (
    <section className={`${styles.panel} ${styles.interestPanel}`} aria-label="Futures options positioning">
      <div className={styles.panelHead}>
        <div><span className={styles.eyebrow}>{rows.every(s=>s.source.frequency==="twice weekly") ? "TWICE-WEEKLY CFTC REPORT" :
          rows.some(s=>s.source.frequency==="twice weekly") ? "CFTC REPORT" : "WEEKLY CFTC REPORT"}</span><h3>Futures options positioning</h3></div>
        <button onClick={onInspect} aria-label="Inspect CFTC futures options sources"><ArrowUpRight size={18} /></button>
      </div>
      <p className={styles.panelSubtitle}>Options contribution to open interest, in futures equivalents</p>
      <dl className={styles.futuresOptionsRows}>
        {rows.map(signal => {
          const point = signal.series.at(-1), previous = signal.series.at(-2);
          const change = point && previous ? point.value - previous.value : null;
          const status = effectiveStatus(signal, reference);
          return (
            <div key={signal.id}>
              <dt>{signal.shortLabel}</dt>
              <dd>
                <strong>{point ? number(point.value, 0) : "Unavailable"}</strong>
                {point && <span>{datedYear(point.date)}{status === "stale" ? " · Stale" : ""}</span>}
                {previous && change !== null && <span className={styles.futuresWeek}>
                  <b>{change > 0 ? "+" : ""}{number(change, 0)}</b> since {datedYear(previous.date)}
                  <span>Previous {number(previous.value, 0)}</span>
                </span>}
                {signal.collectionNote && <p className={styles.finePrint}>{signal.collectionNote}</p>}
              </dd>
            </div>
          );
        })}
      </dl>
      <p className={styles.finePrint}>CFTC converts options to futures equivalents using exchange delta factors. Changes can reflect both positions and deltas. ETF option chains and implied volatility have separate coverage.</p>
      <OptionGroups rows={rows} />
      {rows[0].optionInterestReports && <div className={styles.futuresLinks}>
        {rows[0].optionInterestReports.map(r=><a key={r.date} href={combinedReportUrl(r.date)}>
          Combined report · {datedYear(r.date)} <ArrowUpRight size={14} aria-hidden /></a>)}
      </div>}
    </section>
  );
}
function TaiwanMarket({ signals, reference, onInspect }: { signals: Signal[]; reference: string; onInspect: () => void }) {
  const rows = signals.filter(signal => signal.id === "twse-taiex-price" || signal.id === "twse-taiex-return");
  if (!rows.length) return null;
  return (
    <section className={`${styles.panel} ${styles.taiwanPanel}`} aria-label="Taiwan equity indices">
      <div className={styles.panelHead}>
        <div><span className={styles.eyebrow}>INTERNATIONAL EQUITIES</span><h3>Taiwan, at the close.</h3></div>
        <button onClick={onInspect} aria-label="Inspect Taiwan index sources"><ArrowUpRight size={18} /></button>
      </div>
      <p className={styles.panelSubtitle}>TAIEX · Taiwan listed equities · dated end-of-day observations</p>
      <div className={styles.taiwanRows}>
        {rows.map(signal => {
          const latest = signal.series.at(-1), change = signal.metrics.find(m => m.label === "Observed-session change"), status = effectiveStatus(signal, reference);
          return (
            <div className={styles.taiwanRow} key={signal.id}>
              <div className={styles.taiwanLabel}>
                <strong>{signal.shortLabel}</strong>
                <span>{latest ? `${datedYear(latest.date)} · Taiwan session` : "Observation unavailable"}</span>
                <span>{signal.id === "twse-taiex-return" ? "Distributions reinvested" : "Price index · distributions excluded"}</span>
                {status !== "available" && <span className={styles.status}>{status === "stale" ? "Stale observation" : "Unavailable"}</span>}
              </div>
              <div className={styles.taiwanValue}>
                <strong>{latest ? latest.value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</strong>
                <span>index points</span>
                <span className={change ? change.value >= 0 ? styles.up : styles.down : undefined}>
                  {change ? `${change.value < 0 ? "−" : change.value > 0 ? "+" : ""}${Math.abs(change.value).toFixed(2)}% vs prior observation` : "Prior observation unavailable"}
                </span>
              </div>
              <div className={styles.taiwanChart}>
                {signal.series.length > 1 ? <Sparkline series={signal.series} label={`${signal.shortLabel}, index points, independent scale`} /> : <div className={styles.noChart}>{latest ? "One observed session" : "No observed series"}</div>}
                {latest && <span>{signal.series.length} sessions · {date(signal.series[0].date)}–{date(latest.date)}</span>}
              </div>
              {signal.collectionNote && <p className={styles.taiwanNotice}>{signal.collectionNote}</p>}
            </div>
          );
        })}
      </div>
      <p className={styles.finePrint}>Two related measures, each on its own scale. Taiwan context only; neither casts a directional vote or supplies US ETF outcomes. Other regions remain incomplete. {rows.some(s => s.twseMonthStart) ? "The prior total-return close matches the exchange’s daily change report." : "A change requires two verified closing levels."}</p>
      <div className={styles.taiwanAttribution}>
        {rows.filter(s => s.source.observedAt).map(s => <span key={s.id}>{s.twseMonthStart
          ? taiwanReturnCredit(s.series[0].date, s.source.observedAt!)
          : taiwanDataCredit(s.id, s.source.observedAt!.slice(0, 4))}</span>)}
        <span>{TAIWAN_OPEN_DATA_NOTICE}</span>
        <a href={TAIWAN_LICENSE_URL} target="_blank" rel="noopener noreferrer">Open Government Data License 1.0 <ExternalLink size={13} /></a>
        {rows.some(s => s.twseDated) && <span>{taiwanDataCredit("twse-return-daily", rows.find(s => s.twseDated)!.source.observedAt!.slice(0, 4))}</span>}
        <span>{rows.some(s => s.twseDated) ? TAIWAN_DATED_NOTICE : TAIWAN_TRANSFORM_NOTICE}</span>
      </div>
    </section>
  );
}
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
function Divergence({
  value,
  muted = false,
}: {
  value: number | null;
  muted?: boolean;
}) {
  return (
    <div className={styles.divergence} aria-hidden="true">
      <span />
      <i
        style={{
          left: value !== null && value < 0 ? `${50 + value * 50}%` : "50%",
          width: value === null ? "0%" : `${Math.abs(value) * 50}%`,
          background: muted
            ? "var(--text-muted)"
            : value !== null && value < 0
              ? "var(--negative)"
              : "var(--positive)",
        }}
      />
    </div>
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
  family,
  snapshot,
  instrument,
  now,
  onClose,
}: {
  term: string;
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
  const definition = FAMILIES.find((item) => item.id === family);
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
          <EarlyTrading panel={partial} date={tapeDate} />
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
            {signal.status === "available" && visibleAttribution.has(signal.id) && (
              <p className={styles.finePrint}>{signal.source.attribution}</p>
            )}
            {signal.collectionNote && (
              <p className={styles.finePrint}>{signal.collectionNote}</p>
            )}
            {signal.series.length > 1 && !signal.issuerMargin && !signal.issuerAdjusted && (
              <Sparkline
                series={signal.series}
                label={signal.title}
                large
                stepped={signal.source.frequency === "daily policy level"}
              />
            )}
            {signal.id === "morning-tape-MARKET" ?
              <EarlyTrading panel={earlyTradingRows(snapshot.signals, signal.metrics[0].date)} date={signal.metrics[0].date} /> :
             signal.futuresAccounts ? <FuturesPositions panel={signal.futuresAccounts} market={signal.title.split(" · ")[0]} /> :
             signal.managerFunds ? <ManagerPositions panel={signal.managerFunds} instrument={instrument} /> :
             signal.issuerAdjusted ? <AdjustedEarningsTable evidence={signal.issuerAdjusted} /> :
             signal.issuerMargin ? <EarningsMarginTable evidence={signal.issuerMargin} /> :
             signal.fedProjections ? <FedProjectionTable evidence={signal.fedProjections}
               dealer={snapshot.signals.find(s => s.dealerPolicy && s.instruments.includes(instrument) && effectiveStatus(s,now)==="available")} /> :
             signal.dealerPolicy ? <DealerRateTable evidence={signal.dealerPolicy} /> : !!signal.metrics.length && (
              <dl className={styles.sourceFacts}>
                {signal.metrics.map((metric, i) => (
                  <div key={metric.label + metric.date + i}>
                    <dt>{metric.label}</dt>
                    <dd>
                      {signalMetricLabel(metric, signal.family)} ·{" "}
                      {datedYear(metric.date)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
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
function Curve({ signals }: { signals: Signal[] }) {
  const selected = ["DGS2", "DGS10", "DGS30"].map((id) =>
    signals.find((signal) => signal.id === `fred-${id}`),
  );
  const common = selected[0]?.series
    .map((point) => point.date)
    .filter((day) =>
      selected.every((signal) =>
        signal?.series.some((point) => point.date === day),
      ),
    )
    .at(-1);
  const values = selected.map(
    (signal) =>
      signal?.series.find((point) => point.date === common)?.value ?? null,
  );
  if (!common || values.some((value) => value === null))
    return <p className={styles.muted}>No complete same-date yield curve.</p>;
  const numbers = values as number[],
    min = Math.floor((Math.min(...numbers) - 0.2) * 2) / 2,
    max = Math.ceil((Math.max(...numbers) + 0.2) * 2) / 2;
  const xs = [30, 150, 330],
    ys = numbers.map((value) => 140 - ((value - min) / (max - min)) * 110);
  return (
    <>
      <div className={styles.curveMetrics}>
        {numbers.map((value, i) => (
          <div key={i}>
            <span>{[2, 10, 30][i]} YEAR</span>
            <strong>
              {value.toFixed(2)}
              <small>%</small>
            </strong>
          </div>
        ))}
      </div>
      <svg
        className={styles.curve}
        viewBox="0 0 360 180"
        role="img"
        aria-label={`Treasury yield curve on ${date(common)}: 2-year ${numbers[0]}%, 10-year ${numbers[1]}%, 30-year ${numbers[2]}%.`}
      >
        {[40, 85, 130].map((y) => (
          <line
            key={y}
            x1="15"
            x2="345"
            y1={y}
            y2={y}
            stroke="var(--border)"
            strokeDasharray="3 5"
          />
        ))}
        <polyline
          points={xs.map((x, i) => `${x},${ys[i]}`).join(" ")}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="3"
        />
        {xs.map((x, i) => (
          <g key={x}>
            <circle
              cx={x}
              cy={ys[i]}
              r="5"
              fill="var(--panel)"
              stroke="var(--accent)"
              strokeWidth="3"
            />
            <text
              x={x}
              y="169"
              textAnchor="middle"
              className={styles.gaugeCaption}
            >
              {[2, 10, 30][i]}Y
            </text>
          </g>
        ))}
      </svg>
      <div className={styles.chartFoot}>
        <span>
          10Y − 2Y{" "}
          <strong>{number((numbers[1] - numbers[0]) * 100, 0)} bp</strong>
        </span>
        <span>{date(common)} · FRED</span>
      </div>
    </>
  );
}
function Liquidity({ signals }: { signals: Signal[] }) {
  const assets = signals.find((signal) => signal.id === "fred-WALCL"),
    treasury = signals.find((signal) => signal.id === "fred-WTREGEN"),
    repo = signals.find((signal) => signal.id === "fred-RRPONTSYD");
  const series =
    assets?.series.flatMap((point) => {
      const cash = treasury?.series.find((item) => item.date === point.date),
        reverse = repo?.series.find((item) => item.date === point.date);
      return cash && reverse
        ? [
            {
              date: point.date,
              value: (point.value - cash.value) / 1000 - reverse.value,
            },
          ]
        : [];
    }) ?? [];
  const latest = series.at(-1),
    previous = series.at(-2),
    change = latest && previous ? latest.value - previous.value : null;
  return (
    <>
      <div className={styles.bigValue}>
        {latest ? `$${number(latest.value / 1000, 2)}` : "—"}
        <small>{latest ? "trillion" : ""}</small>
      </div>
      <div className={change !== null && change >= 0 ? styles.up : styles.down}>
        {change === null
          ? "Awaiting aligned observations"
          : `${change >= 0 ? "+" : "−"}$${number(Math.abs(change), 1)}bn since prior common date`}
      </div>
      <Sparkline
        series={series}
        label="Fed assets minus Treasury cash and overnight reverse repo, in billions of dollars"
        color="var(--positive)"
        large
      />
      <p className={styles.chartFoot}>
        Fed assets − TGA − ON RRP ·{" "}
        {latest ? date(latest.date) : "no common date"}
      </p>
      <p className={styles.finePrint}>
        A US liquidity proxy. Components are aligned by observation date; this
        is not total global liquidity.
      </p>
    </>
  );
}

function CapitalPanels({
  signals,
  now,
  onInspect,
}: {
  signals: Signal[];
  now: string;
  onInspect: () => void;
}) {
  const inward = signals.find((s) => s.id === "tic-for_lt_total"),
    treasuryRelease = signals.find((s) => s.ticRelease)?.ticRelease,
    outward = signals.find((s) => s.id === "tic-us_lt_total"),
    privateEquity = signals.find((s) => s.id === "sec-private-equity-assets"),
    privateCredit = signals.find((s) => s.id === "fed-private-credit-loans"),
    euroEquity = signals.find((s) => s.id === "ecb-private-equity-net-issues"),
    oregon = signals.find((s) => s.operfCapital);
  if (!inward && !privateEquity && !privateCredit && !euroEquity && !oregon) return null;
  const latest = inward?.series.at(-1),
    out = outward?.series.find((p) => p.date === latest?.date),
    net = latest && out ? latest.value - out.value : null,
    rows = [
      ["for_lt_treas", "Treasuries"],
      ["for_lt_agcy", "Agency bonds"],
      ["for_lt_corp", "Corporate bonds"],
      ["for_lt_eqty", "Equities"],
    ].map(([key, label]) => ({
      label,
      value:
        signals
          .find((s) => s.id === `tic-${key}`)
          ?.series.find((p) => p.date === latest?.date)?.value ?? null,
    })),
    scale = Math.max(1, ...rows.map((row) => Math.abs(row.value ?? 0))),
    gross = privateEquity?.metrics.find((m) => m.label === "Gross asset value"),
    nav = privateEquity?.metrics.find((m) => m.label === "Net asset value"),
    count = privateEquity?.metrics.find((m) => m.label === "Reported funds"),
    month = latest
      ? new Date(`${latest.date}T12:00:00Z`).toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        })
      : null;
  const privateEquityAssets = (<>
        <p className={styles.panelSubtitle}>
          {gross
            ? `Period ended ${datedYear(gross.date)}`
            : "Awaiting reported aggregates"}{" "}
          · SEC Form PF
        </p>
        <span className={styles.status}>
          {privateEquity
            ? effectiveStatus(privateEquity, now) === "stale"
              ? "Stale · historical context"
              : privateEquity.status === "available"
                ? "Reported asset stock"
                : "Unavailable"
            : "Unavailable"}
        </span>
        <div className={styles.bigValue}>
          {gross ? `$${number(gross.value / 1000, 2)}` : "—"}
          <small>{gross ? "trillion gross assets" : ""}</small>
        </div>
        {privateEquity && (
          <Sparkline
            series={privateEquity.series}
            label="SEC reported aggregate private-equity gross assets in billions of dollars"
            large
          />
        )}
        <div className={styles.chartFoot}>
          <span>
            {nav
              ? `$${number(nav.value / 1000, 2)}T net assets`
              : "Net assets unavailable"}
          </span>
          <span>
            {count
              ? `${number(count.value, 0)} reported funds`
              : "Fund count unavailable"}
          </span>
        </div>
        <p className={styles.finePrint}>
          Assets are not capital calls, distributions or today's investment
          flows. Most advisers report annually; the source is published with a
          substantial lag. No directional vote.
        </p>
  </>);
  return (
    <div className={`${styles.twoColumns} ${styles.capitalPanels}`}>
      <section className={styles.panel} aria-label="Cross-border capital flows">
        <div className={styles.panelHead}>
          <h3>Where capital is moving</h3>
          <button onClick={onInspect} aria-label="Inspect capital-flow sources">
            <ArrowUpRight size={18} />
          </button>
        </div>
        <p className={styles.panelSubtitle}>
          {month ?? "Awaiting monthly data"} · Treasury cross-border
          transactions
        </p>
        {inward && effectiveStatus(inward, now) === "stale" && (
          <span className={styles.status}>Stale observation</span>
        )}
        <div className={styles.bigValue}>
          {net === null ? "—" : `$${number(Math.abs(net), 1)}`}
          <small>{net === null ? "" : "billion"}</small>
        </div>
        <p className={styles.panelSubtitle}>
          {net === null
            ? "No aligned inward and outward observations"
            : `Net ${net >= 0 ? "inward" : "outward"} long-term securities transactions`}
        </p>
        <div
          className={styles.flowBars}
          aria-label="Foreign net purchases of US securities in billions of dollars"
        >
          {rows.map((row) => (
            <div key={row.label}>
              <span>{row.label}</span>
              <div className={styles.flowTrack} aria-hidden="true">
                <i
                  style={{
                    left:
                      row.value !== null && row.value < 0
                        ? `${50 - (Math.abs(row.value) / scale) * 50}%`
                        : "50%",
                    width:
                      row.value === null
                        ? "0%"
                        : `${(Math.abs(row.value) / scale) * 50}%`,
                    background:
                      row.value !== null && row.value < 0
                        ? "var(--text-muted)"
                        : "var(--accent)",
                  }}
                />
              </div>
              <strong>
                {row.value === null
                  ? "—"
                  : `${row.value >= 0 ? "+" : "−"}${number(Math.abs(row.value), 1)}`}
              </strong>
            </div>
          ))}
        </div>
        <p className={styles.finePrint}>
          Bars show foreign net purchases of US assets ($bn).{" "}
          {latest && out
            ? `Total $${number(latest.value, 1)}bn, less $${number(out.value, 1)}bn of US net purchases abroad.`
            : "Both totals must share a reporting month."}{" "}
          Negative means net sales.
        </p>
        {treasuryRelease && treasuryRelease.observationMonth === latest?.date.slice(0, 7) && (
          <details className={styles.olderCapital}>
            <summary>Who bought Treasuries in {month}</summary>
            <p>Foreign private investors recorded net {treasuryRelease.netTreasuryPrivate < 0 ? "sales" : "purchases"} of
              {" "}${number(Math.abs(treasuryRelease.netTreasuryPrivate), 1)} billion. Foreign official institutions recorded
              net {treasuryRelease.netTreasuryOfficial < 0 ? "sales" : "purchases"} of
              {" "}${number(Math.abs(treasuryRelease.netTreasuryOfficial), 1)} billion.</p>
            <a href={treasuryRelease.url}>Treasury release of {datedYear(treasuryRelease.releasedAt.slice(0, 10))}</a>
          </details>
        )}
        <p className={styles.finePrint}>
          Lagged monthly flows, excluding short-term and banking flows. Changes
          in asset values are separate. No daily directional vote.
        </p>
      </section>
      <section
        className={styles.panel}
        aria-label="Private-capital context"
      >
        <div className={styles.panelHead}>
          <h3>The private-capital backdrop</h3>
          <button
            onClick={onInspect}
            aria-label="Inspect private-capital sources"
          >
            <ArrowUpRight size={18} />
          </button>
        </div>
        {privateCredit ? (
          <>
            <PrivateCreditContext signal={privateCredit} now={now} />
            <details className={styles.olderCapital}>
              <summary>
                Older private-equity assets · {gross ? datedYear(gross.date) : "unavailable"}
                {privateEquity && effectiveStatus(privateEquity, now) === "stale" ? " · stale" : ""}
              </summary>
              {privateEquityAssets}
            </details>
          </>
        ) : privateEquityAssets}
        {euroEquity && <EuroPrivateEquity signal={euroEquity} now={now} />}
        {oregon?.operfCapital && (
          <details className={styles.olderCapital}>
            <summary>Oregon pension contributions and distributions · {datedYear(oregon.operfCapital.current.period)}
              {effectiveStatus(oregon, now) === "stale" ? " · stale" : ""}
            </summary>
            <p>{oregon.summary}</p>
            <p>{oregon.limitation}</p>
            <a href={oregon.operfCapital.previous.url}>Previous Oregon Treasury schedule</a>
            {" · "}
            <a href={oregon.operfCapital.current.url}>Current Oregon Treasury schedule</a>
          </details>
        )}
      </section>
    </div>
  );
}

function EventProbabilities({ signals, inspect }: { signals: Signal[]; inspect: () => void }) {
  const rows = signals.filter(s => s.eventOdds && s.source.observedAt);
  if (!rows.length) return null;
  return (
    <section aria-label="Prediction markets" className={styles.odds}>
      <div className={styles.oddsHead}>
        <h3>Prediction markets</h3>
        <button type="button" onClick={inspect} aria-label="Inspect prediction market sources">
          Sources <ArrowUpRight size={14} />
        </button>
      </div>
      <div className={styles.oddsGrid}>
        {rows.map(s => {
          const info = s.eventOdds!, observation = s.source.observedAt!;
          const core = info.method === "pmp-core-price-v1";
          return (
            <article key={s.id}>
              <span className={styles.eyebrow}>{core ? "U.S. inflation" : "Federal Reserve"} · {datedYear(core ? info.anchor.nextRelease : info.meeting)}</span>
              <h4>{core ? "Core CPI above " + info.anchor.threshold.toFixed(1) + "% year over year" : "No change in the Fed target range"}</h4>
              <dl>
                {s.metrics.filter(m => m.unit === "%").map(m => (
                  <div key={m.label} className={styles.oddsTrack}>
                    <dt>{core ? "Kalshi" : date(m.date)}</dt>
                    <dd>
                      <span aria-hidden="true"><i style={{ width: m.value + "%" }} /></span>
                      <b>{number(m.value,4)}%</b>
                    </dd>
                  </div>
                ))}
              </dl>
              <p>{core ? (
                <>{date(observation)} at {time(observation)} ET · {number(info.volume24h,0)} contracts in 24 hours</>
              ) : (
                <>Kalshi daily closes · Same meeting</>
              )}</p>
            </article>
          );
        })}
      </div>
      <footer>
        <span>Market probabilities · No ETF vote</span>
        <span><span>Data from PredictionMarketsPicks</span>{" "}
          {rows.map(s => <a key={s.id} href={s.source.url} target="_blank" rel="noopener noreferrer">
            {s.id === "pmp-core-cpi-yoy" ? "CPI" : "Fed"}</a>)}
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>
        </span>
      </footer>
    </section>
  );
}

function eventLabel(item: Catalyst) {
  const zone =
    item.dateZone === "Asia/Tokyo"
      ? "Tokyo"
      : item.dateZone === "Europe/London"
        ? "London"
        : item.dateZone === "Europe/Berlin"
          ? "Frankfurt"
          : null;
  return item.at.length === 10
    ? `${date(item.at)} · ${zone ? `${zone} date` : "date only"}`
    : `${date(item.at)} · ${time(item.at)} ET`;
}
function NewsPanel({
  pulse,
  onInspect,
  collectionNote,
}: {
  pulse: NewsPulse;
  onInspect: () => void;
  collectionNote?: string;
}) {
  const bins = [
    {
      label: "Negative language",
      count: pulse.negative,
      color: "var(--negative)",
    },
    {
      label: "Balanced language",
      count: pulse.balanced,
      color: "var(--text-muted)",
    },
    {
      label: "Positive language",
      count: pulse.positive,
      color: "var(--positive)",
    },
  ];
  return (
    <section
      className={`${styles.panel} ${styles.newsPanel}`}
      aria-label="Global financial news sample"
    >
      <div className={styles.panelHead}>
        <div>
          <span className={styles.eyebrow}>THE NEWS CYCLE</span>
          <h3>The language around the market.</h3>
        </div>
        <button
          className={styles.iconButton}
          onClick={onInspect}
          aria-label="Inspect news sources"
        >
          <Info size={16} />
        </button>
      </div>
      <p className={styles.muted}>
        {pulse.storyCount} sampled {pulse.storyCount===1?"story":"stories"} · {pulse.publishers} {pulse.publishers===1?"publisher":"publishers"} ·
        English-language global coverage
      </p>
      {pulse.lookback && (
        <p className={styles.finePrint}>
          {pulse.lookback.empty.length===1 ? "The next batch had" : `The next ${pulse.lookback.empty.length} batches had`}{" "}
          no finance matches. This sample is from {date(pulse.batchAt)} at {time(pulse.batchAt)} ET.
        </p>
      )}
      {collectionNote && <p className={styles.finePrint}>{collectionNote}</p>}
      <div
        className={styles.newsDistribution}
        role="img"
        aria-label={bins
          .map((bin) => `${bin.count} ${bin.label.toLowerCase()} stories`)
          .join(", ")}
      >
        {bins.map((bin) => (
          <span
            key={bin.label}
            style={{
              width: `${(bin.count / pulse.storyCount) * 100}%`,
              background: bin.color,
            }}
          />
        ))}
      </div>
      <div className={styles.newsLegend}>
        {bins.map((bin) => (
          <span key={bin.label}>
            <i style={{ background: bin.color }} />
            <strong>{bin.count}</strong>
            <span>{bin.label}</span>
          </span>
        ))}
      </div>
      <p className={styles.finePrint}>
        A 15-minute discovery batch, not a full-day survey. Positive language is
        not a bullish forecast. This tone sample casts no directional vote.
      </p>
      <div className={styles.newsStories}>
        {pulse.stories.slice(0, 6).map((story) => (
          <a
            key={story.id}
            href={story.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>
              {story.domain} ·{" "}
              {story.publishedAt
                ? `published ${date(story.publishedAt)} ${time(story.publishedAt)} ET`
                : "publication time not supplied"}
            </span>
            <strong>
              {story.title}
              <ArrowUpRight size={14} />
            </strong>
            <small>
              Tone {story.tone > 0 ? "+" : ""}
              {number(story.tone, 1)} · {story.mentions} matched article
              {story.mentions === 1 ? "" : "s"}
            </small>
          </a>
        ))}
      </div>
      <p className={styles.chartFoot}>
        <a
          href="https://www.gdeltproject.org/"
          target="_blank"
          rel="noopener noreferrer"
        >
          The GDELT Project
        </a>{" "}
        <time dateTime={pulse.batchAt}>Batch {date(pulse.batchAt)} {time(pulse.batchAt)} ET</time>
        <a href={pulse.sourceUrl} target="_blank" rel="noopener noreferrer">
          Data source
        </a>
      </p>
    </section>
  );
}

function PolicyRates({
  signals,
  reference,
  onInspect,
  survey,
}: {
  signals: Signal[];
  reference: string;
  onInspect: (family: Family) => void;
  survey?: Signal;
}) {
  if (!signals.some((signal) => signal.id.startsWith("policy-"))) return null;
  const rows = policyReadings(signals, reference),
    values = rows.flatMap((row) =>
      row.lower === null || row.upper === null ? [] : [row.lower, row.upper],
    );
  const min = Math.min(0, Math.floor(Math.min(...values, 0))),
    max = Math.max(5, Math.ceil(Math.max(...values, 5))),
    position = (value: number) => ((value - min) / (max - min)) * 100;
  return (
    <section
      className={`${styles.panel} ${styles.policyPanel}`}
      aria-label="Central-bank policy rates"
    >
      <div className={styles.panelHead}>
        <div>
          <span className={styles.eyebrow}>THE GLOBAL COST OF MONEY</span>
          <h3>{rows.length === 5 ? "Five" : "Four"} policy desks. Different settings.</h3>
        </div>
      </div>
      <p className={styles.panelSubtitle}>
        Official nominal policy rates · shared percent scale
      </p>
      <div className={styles.policyLanes}>
        {rows.map((row) => (
          <button
            key={row.currency}
            className={styles.policyRow}
            onClick={() => onInspect(row.family)}
            aria-label={`Inspect ${row.name} rate`}
          >
            <span className={styles.policyLabel}>
              <strong>
                {row.currency} <span>{row.name}</span>
              </strong>
              <small>{row.definition}</small>
            </span>
            <span className={styles.policyTrack} aria-hidden="true">
              {[0, 25, 50, 75, 100].map((tick) => (
                <i
                  className={styles.policyTick}
                  style={{ left: `${tick}%` }}
                  key={tick}
                />
              ))}
              {row.lower !== null && row.upper !== null && (
                <>
                  <i
                    className={styles.policyRange}
                    style={{
                      left: `${position(row.lower)}%`,
                      width: `${position(row.upper) - position(row.lower)}%`,
                      opacity: row.stale ? 0.4 : 1,
                    }}
                  />
                  <i
                    className={`${styles.policyDot} ${row.approximate ? styles.approximateDot : ""}`}
                    style={{
                      left: `${position(row.lower)}%`,
                      opacity: row.stale ? 0.4 : 1,
                    }}
                  />
                  {row.upper !== row.lower && (
                    <i
                      className={styles.policyDot}
                      style={{
                        left: `${position(row.upper)}%`,
                        opacity: row.stale ? 0.4 : 1,
                      }}
                    />
                  )}
                </>
              )}
            </span>
            <span className={styles.policyValue}>
              {row.lower === null
                ? "—"
                : `${row.approximate ? "≈ " : ""}${number(row.lower, 2)}${row.upper !== row.lower ? `–${number(row.upper!, 2)}` : ""}%`}
              <small>
                {row.at ? date(row.at) : "Unavailable"}
                {row.stale ? " · stale" : ""}
              </small>
            </span>
            <span className={styles.policyDateNote}>
              {row.note}
              {row.at ? ` · ${datedYear(row.at)}` : ""}
              <ArrowUpRight size={12} />
            </span>
          </button>
        ))}
        <div
          className={`${styles.policyRow} ${styles.policyAxis}`}
          aria-hidden="true"
        >
          <span />
          <div>
            {[0, 25, 50, 75, 100].map((tick) => (
              <span key={tick} style={{ left: `${tick}%` }}>
                {number(min + ((max - min) * tick) / 100, 2)}%
              </span>
            ))}
          </div>
          <span />
        </div>
      </div>
      <p className={styles.chartFoot}>
        A range, a deposit rate, Bank Rate and an approximate target measure
        different policy settings. Dates vary. These levels alone do not
        forecast currencies or the next rate decision. Select a bank to inspect
        its source.
      </p>
      {survey && survey.source.observedAt && survey.source.releasedAt && (
        <p className={styles.chartFoot}>
          <a href={survey.source.url} target="_blank" rel="noopener noreferrer">
            Bank of Canada Market Participants Survey
          </a>{" "}
          · {survey.summary} Fieldwork ended {datedYear(survey.source.observedAt)}.
          Published {datedYear(survey.source.releasedAt)}.
        </p>
      )}
    </section>
  );
}

function ReviewedDevelopments({
  snapshot,
  instrument,
  reference,
}: {
  snapshot: Snapshot;
  instrument: Instrument;
  reference: string;
}) {
  const review = snapshot.review;
  if (!review) return null;
  const developments = review.developments
    .filter((item) =>
      item.impacts.some((impact) => impact.instrument === instrument),
    )
    .slice(0, 3);
  if (!developments.length) return null;
  return (
    <section
      className={styles.reviewedSection}
      aria-label="Reviewed market developments"
    >
      <div className={styles.sectionHeading}>
        <div>
          <span className={styles.eyebrow}>
            FACT → TRANSMISSION → YOUR MARKET
          </span>
          <h2>What changed. Why it matters.</h2>
        </div>
        <span>{names[instrument]} · selected primary sources</span>
      </div>
      <div className={styles.reviewedGrid}>
        {developments.map((item) => {
          const sources = item.sourceIds.map(
            (id) => review.sources.find((source) => source.id === id)!,
          );
          const impact = item.impacts.find(
            (entry) => entry.instrument === instrument,
          )!;
          const signal = snapshot.signals.find(
            (entry) => entry.id === `review-${item.id}`,
          )!;
          const stale = effectiveStatus(signal, reference) !== "available";
          return (
            <article className={styles.reviewedCard} key={item.id}>
              <div className={styles.reviewedMeta}>
                <span>{date(sources[0].publishedAt)} · published</span>
                <span>{stale ? "Older context" : "Source checked"}</span>
              </div>
              <h3>{item.title}</h3>
              <div className={styles.transmission}>
                <ArrowRight size={20} aria-hidden="true" />
                <div>
                  <span className={styles.eyebrow}>POSSIBLE MARKET EFFECT</span>
                  <strong>{impact.channel}</strong>
                </div>
              </div>
              <details>
                <summary>Read the context & sources</summary>
                <span className={styles.eyebrow}>REPORTED FACTS</span>
                <p>{item.facts}</p>
                <span className={styles.eyebrow}>EDITORIAL INTERPRETATION</span>
                <p className={styles.interpretation}>{impact.interpretation}</p>
                <p>{item.limitation}</p>
                {sources.map((source) => (
                  <a
                    key={source.id}
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {source.name}
                    <ArrowUpRight size={13} />
                  </a>
                ))}
              </details>
            </article>
          );
        })}
      </div>
      <p className={styles.chartFoot}>
        Facts and editorial interpretation are separate. No measured price
        reaction or directional vote is implied. Reviewed{" "}
        {date(review.reviewedAt)} at {time(review.reviewedAt)} ET; original
        publication dates remain above.
      </p>
    </section>
  );
}

export default function MorningBoard({
  initial,
  details,
  history,
  performance,
  dailySettlements = [],
  experiments,
  kibotResearch,
  communityEnabled = false,
}: {
  initial: ReturnType<typeof briefingSummary>;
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
  const moves = useMemo(() => snapshot ? closingMoves(snapshot) : initial.moves, [snapshot, initial.moves]);
  const [family, setFamily] = useState<Family | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const query = useSearchParams();
  const instrument = INSTRUMENTS.find(value => value === query.get("scope")) ?? "MARKET";
  const horizon = HORIZONS.find(value => value === query.get("horizon")) ?? "daily";
  const tab = (["morning", "signals", "history"] as const).find(value => value === query.get("view")) ?? "morning";
  const filter = (["voting", "context", "missing"] as const).find(value => value === query.get("group")) ?? "all";
  const [signalQuery,setSignalQuery] = useState("");
  const period = query.get("days")==="20"?2:query.get("days")==="5"?1:0;
  function selectView(key: "scope" | "horizon" | "view" | "days" | "group", value: string, group: typeof filter = "all") {
    const url = new URL(window.location.href);
    if (value === { scope: "MARKET", horizon: "daily", view: "morning", days: "1", group: "all" }[key]) url.searchParams.delete(key);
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
  const revealEvidence = useCallback(() => {
    // Start both requests together, but let Suspense own the component load.
    void loadEvidence().catch(()=>{});
    void loadSources();
  }, [loadSources]);
  const disclosure = { onExpand: revealEvidence, fallback: sourceStatus };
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
  const wholesale = signals.find(s=>s.id==="hrtf-market-orders");
  const sessionRanges = visibleSessionRanges(snapshot?.regularSessionRanges, instrument, horizon, reference);
  const moveRows = signals.filter(s=>s.id.startsWith("etf-implied-moves-") &&
    (instrument==="MARKET"||s.instruments.includes(instrument)));
  const chartRows = horizon === "daily" ? signals.filter(s =>
    s.id.startsWith(CHART_PREFIX) && (instrument === "MARKET" || s.instruments.includes(instrument)) &&
    effectiveStatus(s, reference) === "available") : [];
  const consensus = snapshot ? asIssuedConsensus(snapshot, instrument, horizon) :
    initial.consensus?.find(row => row.instrument === instrument && row.horizon === horizon);
  if (!consensus) throw new Error("Missing published outlook");
  const current = signals.filter((signal) =>
      signal.instruments.includes(instrument),
    );
  const available = current.filter(
    (signal) => effectiveStatus(signal, reference) === "available",
  );
  const householdEquity = current.find(signal => signal.householdEquity && signal.series.length && signal.source.releasedAt);
  const federalTransfers = current.find(signal => signal.id === "frtib-us-stock-transfers" && signal.status === "available");
  const schwabRetail = current.find(signal => signal.schwabRetailFlows && signal.status === "available");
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
  const fomcEve = kibotResearch?.studies.find((row): row is FomcEveStudyRow => "testEves" in row);
  const ofrStudy = kibotResearch?.studies.find(row => "nativeOnlySamples" in row);
  const geographicStudy = kibotResearch?.studies.find(row => "deferredNativeSamples" in row);
  const electionStudy = kibotResearch?.studies.find(row => "test2020Samples" in row);
  const manufacturingStudy = kibotResearch?.studies.find(row => "priorTechnicalTestSamples" in row);
  const timing = snapshot ? editionTiming(snapshot, history) : initial.timing;
  const cohort = performanceView(
    performance,
    instrument,
    horizon,
    edition.engineVersion,
  );
  const pendingTargets = (performance.awaiting[`${edition.id}/${horizon}`] ?? []).filter(
    ticker => instrument === "MARKET" || ticker === instrument,
  );
  const learning = performance.learning.filter(
    (item) =>
      (instrument === "MARKET" || item.instrument === instrument) &&
      item.horizon === horizon &&
      item.engineVersion === edition.engineVersion,
  );
  const fx = signals.filter(
    (signal) => signal.id.startsWith("fx-") && signal.series.length,
  );
  const institutions = current.filter(
    (signal) => signal.id.startsWith("cftc-") && signal.metrics.length,
  );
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
  const reported = current.filter(
    (signal) => signal.id.startsWith("earnings-") && signal.metrics.length,
  );
  const supportive = consensus.families
    .filter((item) => item.score !== null && item.score > 0.1)
    .sort((a, b) => b.score! - a.score!)
    .slice(0, 3);
  const defensive = consensus.families
    .filter((item) => item.score !== null && item.score < -0.1)
    .sort((a, b) => a.score! - b.score!)
    .slice(0, 3);
  const describeFamilies = (items: typeof supportive) =>
    items.length
      ? items.map((item) => item.label.toLowerCase()).join(", ")
      : "No family currently clears the directional threshold";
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
  const visibleFamilies = (tab === "signals" ? FAMILIES : []).flatMap(definition=>{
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
          <button onClick={async () => {
            if (await chooseIssue(initial.id)) headingRef.current?.focus({ preventScroll: true });
          }}>Return to latest <ArrowRight size={15} aria-hidden="true" /></button>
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
                setPeriod={index=>selectView("days",["1","5","20"][index])} select={symbol=>selectView("scope",symbol)}/>
              {overview}
              <h2 className={layout.moreTitle}>Explore the evidence</h2>
              {!historical && horizon === "daily" && (
                <ResearchSection {...disclosure} number="01" title="Daily readings" description="Market direction across all 15 groups">
                  {snapshot && <>
                  <DirectionalPanel key={instrument} instrument={instrument} cutoff={snapshot.cutoff}
                    rows={directionalPanel(snapshot, instrument)} />
                  </>}
                </ResearchSection>
              )}
              <ResearchSection {...disclosure} number="02" title="Events and headlines" description={nextEvent ? "Next · "+nextEvent.title : "Economic calendar and reviewed news"}>
                {snapshot && <>
              <section
                className={styles.catalystStrip}
                aria-label="Upcoming economic catalysts"
              >
                <div>
                  <span className={styles.eyebrow}>ON THE RADAR</span>
                  <strong>Next catalysts</strong>
                </div>
                {scheduled.slice(0, 3).map((item) => (
                  <a
                    key={item.id}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>{eventLabel(item)}</span>
                    <strong>{item.title}</strong>
                    <small>
                      {item.source} · {item.kind} <ArrowUpRight size={12} />
                    </small>
                  </a>
                ))}
                {!scheduled.length && (
                  <p className={styles.muted}>
                    No upcoming events returned by the connected calendar.
                  </p>
                )}
              </section>
              {scheduled.length > 0 && (
                <details className={styles.calendarExpand}>
                  <summary>
                    Full calendar · {scheduled.length} upcoming events
                  </summary>
                  <p className={styles.muted}>
                    Exact times are shown in Eastern. International date-only
                    events keep their labelled local date. Schedules can change;
                    check the linked source.
                  </p>
                  <div className={styles.calendarGrid}>
                    {scheduled.map((item) => (
                      <a
                        key={item.id}
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.calendarEvent}
                      >
                        <span className={styles.eyebrow}>
                          {eventLabel(item)}
                        </span>
                        <strong>{item.title}</strong>
                        <small>
                          {item.source} · {item.kind}
                          <ArrowUpRight size={13} />
                        </small>
                      </a>
                    ))}
                  </div>
                </details>
              )}
              <EventProbabilities signals={available} inspect={() => setFamily("events")} />
              <ReviewedDevelopments
                snapshot={snapshot}
                instrument={instrument}
                reference={reference}
              />
                </>}
              </ResearchSection>
              <ResearchSection {...disclosure} number="03" title="Rates, liquidity and currencies" description="Treasury yields, dollar exchange rates and global markets">
                {snapshot && <>
              <div className={styles.dashboardGrid}>
                <section className={styles.panel}>
                  <div className={styles.panelHead}>
                    <h3>The price of money</h3>
                    <button
                      onClick={() => setFamily("rates")}
                      aria-label="Inspect rates sources"
                    >
                      <ArrowUpRight size={18} />
                    </button>
                  </div>
                  <p className={styles.panelSubtitle}>US Treasury curve</p>
                  <Curve signals={snapshot.signals} />
                </section>
                <section className={styles.panel}>
                  <div className={styles.panelHead}>
                    <h3>Liquidity underneath</h3>
                    <button
                      onClick={() => setFamily("liquidity")}
                      aria-label="Inspect liquidity sources"
                    >
                      <ArrowUpRight size={18} />
                    </button>
                  </div>
                  <p className={styles.panelSubtitle}>
                    A same-date view of the Fed, Treasury and repo
                  </p>
                  <Liquidity signals={snapshot.signals} />
                </section>
                <section className={`${styles.panel} ${styles.fxPanel}`}>
                  <div className={styles.panelHead}>
                    <h3>The world against the dollar</h3>
                    <button
                      onClick={() => setFamily("fx")}
                      aria-label="Inspect currency sources"
                    >
                      <ArrowUpRight size={18} />
                    </button>
                  </div>
                  <p className={styles.panelSubtitle}>
                    Daily change · ECB reference fixes, not live quotes
                  </p>
                  <div className={styles.fxGrid}>
                    {fx.map((signal) => {
                      const change =
                        signal.metrics.find(
                          (metric) => metric.label === "Daily change",
                        )?.value ?? null;
                      return (
                        <button
                          key={signal.id}
                          onClick={() => setFamily("fx")}
                          className={
                            change !== null && change >= 0
                              ? styles.fxUp
                              : styles.fxDown
                          }
                        >
                          <span>
                            {signal.id.slice(3)}
                            <small>/ USD</small>
                          </span>
                          <strong>
                            {change === null
                              ? "—"
                              : `${change >= 0 ? "+" : ""}${number(change)}%`}
                          </strong>
                          <Sparkline
                            series={signal.series}
                            color={
                              change !== null && change >= 0
                                ? "var(--positive)"
                                : "var(--negative)"
                            }
                            label={signal.title}
                          />
                          <small>
                            {signal.source.observedAt
                              ? date(signal.source.observedAt)
                              : "Unavailable"}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>
              <TaiwanMarket signals={current} reference={reference} onInspect={() => setFamily("international")} />
                </>}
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
                {snapshot && <>
                <PolicyRates
                  signals={snapshot.signals}
                  reference={reference}
                  onInspect={setFamily}
                  survey={available.find(signal => signal.id === BOC_SURVEY_ID)}
                />
                <div className={styles.twoColumns}>
                  <section className={styles.panel}>
                    <div className={styles.panelHead}>
                      <h3>Where institutions stand</h3>
                      <button
                        onClick={() => setFamily("institutions")}
                        aria-label="Inspect institutional positioning"
                      >
                        <ArrowUpRight size={18} />
                      </button>
                    </div>
                    <p className={styles.panelSubtitle}>
                      Net futures positions as a share of open interest
                    </p>
                    <div className={styles.positioning}>
                      {institutions
                        .slice(0, instrument === "MARKET" ? 8 : 4)
                        .map((signal) => (
                          <button
                            key={signal.id}
                            onClick={() => setFamily("institutions")}
                          >
                            <span>
                              {signal.title}
                              <small>
                                Measured {date(signal.source.observedAt!)}
                              </small>
                            </span>
                            <Divergence
                              value={Math.max(
                                -1,
                                Math.min(1, signal.metrics[0].value / 60),
                              )}
                            />
                            <strong
                              className={
                                signal.metrics[0].value >= 0
                                  ? styles.up
                                  : styles.down
                              }
                            >
                              {signal.metrics[0].value >= 0 ? "+" : ""}
                              {number(signal.metrics[0].value, 1)}%
                            </strong>
                          </button>
                        ))}
                    </div>
                    <p className={styles.finePrint}>
                      {institutions.length>0 && institutions.every(s=>s.source.frequency==="twice weekly") ? "CFTC twice weekly" :
                        institutions.some(s=>s.source.frequency==="twice weekly") ? "CFTC" : "CFTC weekly"}, futures only. These are category positions,
                      not ETF flows or named-investor intent.
                    </p>
                  </section>
                  <section className={styles.panel}>
                    <div className={styles.panelHead}>
                      <h3>Across the policy desks</h3>
                      <button
                        onClick={() => setFamily("international")}
                        aria-label="Inspect international sources"
                      >
                        <ArrowUpRight size={18} />
                      </button>
                    </div>
                    <p className={styles.panelSubtitle}>
                      Latest official releases · publication time in New York
                    </p>
                    <div className={styles.timeline}>
                      {snapshot.catalysts
                        .filter((item) => item.kind === "release")
                        .slice(0, 6)
                        .map((item) => (
                          <a
                            key={item.id}
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <div className={styles.timelineDate}>
                              {date(item.at)}
                              <small>{time(item.at)}</small>
                            </div>
                            <div>
                              <span>{item.source}</span>
                              <h4>{item.title}</h4>
                            </div>
                            <ArrowUpRight size={14} />
                          </a>
                        ))}
                    </div>
                  </section>
                </div>
                <FuturesOptions signals={current} reference={reference} onInspect={() => setFamily("institutions")} />
                <ImpliedVolatility signals={snapshot.signals} instrument={instrument} reference={reference} inspect={() => setFamily("options")} />
                {moveRows.length>0 && <OptionMovePanel key={edition.id+instrument} rows={moveRows}
                  older={moveRows.some(s=>effectiveStatus(s,reference)!=="available")} />}
                <OptionProfileTable signals={snapshot.signals} instrument={instrument} reference={reference} />
                {snapshot.optionActivity && <ListedOptions sample={snapshot.optionActivity} instrument={instrument} reference={reference} />}
                {instrument !== "TLT" && snapshot.holdings && (
                  <InstitutionalHoldings
                    holdings={snapshot.holdings}
                    signals={snapshot.signals}
                    reference={reference}
                    onInspect={() => setFamily("institutions")}
                  />
                )}
                <CapitalPanels
                  signals={snapshot.signals}
                  now={reference}
                  onInspect={() => setFamily("capital")}
                />
                </>}
              </ResearchSection>
              <ResearchSection {...disclosure}
                number="06"
                title="News & company earnings"
                description="The news sample · reported results · management outlook"
              >
                {snapshot && <>
                {snapshot.news && (
                  <NewsPanel
                    pulse={snapshot.news}
                    onInspect={() => setFamily("news")}
                    collectionNote={
                      snapshot.signals.find(
                        (s) => s.id === "gdelt-finance-news",
                      )?.collectionNote
                    }
                  />
                )}
                {!!reported.length && (
                  <section
                    className={styles.earningsStrip}
                    aria-label="Reported company revenues"
                  >
                    <div>
                      <span className={styles.eyebrow}>
                        COMPANY REPORTED RESULTS
                      </span>
                      <h3>Inside the earnings cycle</h3>
                      <p>
                        Selected company revenue. This is not an index-wide
                        earnings surprise measure.
                      </p>
                    </div>
                    <div className={styles.earningsCompanies}>
                      {reported.map((signal) => {
                        const growth = signal.metrics.find(
                          (metric) =>
                            metric.label === "Year-over-year revenue change",
                        );
                        return (
                          <button
                            key={signal.id}
                            onClick={() => setFamily("earnings")}
                          >
                            <span>
                              {signal.id.replace("earnings-", "")}
                              <small>
                                Quarter ended {date(signal.source.observedAt!)}
                              </small>
                            </span>
                            <strong>
                              ${number(signal.metrics[0].value, 2)}bn
                            </strong>
                            <span
                              className={
                                growth && growth.value >= 0
                                  ? styles.up
                                  : styles.down
                              }
                            >
                              {growth
                                ? `${growth.value < 0 ? "−" : "+"}${number(Math.abs(growth.value), 1)}% YoY`
                                : "No comparable period"}
                            </span>
                            <Sparkline
                              series={signal.series}
                              label={signal.title}
                            />
                            <ReportedEpsComparison
                              frequency={signal.source.frequency}
                              metrics={signal.metrics}
                              className={styles.comparisonNote}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
                <GuidancePanel snapshot={snapshot} instrument={instrument} reference={reference} />
                </>}
              </ResearchSection>
              <ResearchSection {...disclosure}
                number="07"
                title="Price chart & technicals"
                description={!snapshot ? "Price charts, volatility and session returns" : chartRows.length ? "First hour, volatility and 20-session returns" : sessionRanges.length ? "Saved regular-session range" : "Current TradingView display · separate from saved consensus"}
              >
                {snapshot && <>
                {chartRows.length > 0 && snapshot.regularComparisons && (
                  <SessionReturns charts={chartRows} comparisons={snapshot.regularComparisons}
                    signals={snapshot.signals} session={datedYear(chartRows[0].metrics[0].date)} />
                )}
                {chartRows.length>0 && <RegularChartTable rows={chartRows} session={datedYear(chartRows[0].metrics[0].date)}/>}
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
                </>}
              </ResearchSection>
              <ResearchSection {...disclosure} number="08" title="Community & retail" description={historical ? (householdEquity ? "US household equity transactions" : "Retail sources at publication") : "X, Reddit, Bluesky and retail positioning"}>
                {snapshot && <>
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
                </>}
              </ResearchSection>
              <ResearchSection {...disclosure} number="09" title="What could change the outlook?" description="Supportive and defensive conditions">
                {snapshot && <>
              <section className={styles.scenario}>
                <div>
                  <span className={styles.eyebrow}>
                    {consensus.abstain
                      ? "CONDITIONS TO WATCH · CALL WITHHELD"
                      : "BUILD YOUR PLAN"}
                  </span>
                  <h2>
                    {horizon === "daily"
                      ? "Daily outlook"
                      : `${horizon === "weekly" ? "The week" : "The month"} ahead: conditions, not certainty.`}
                  </h2>
                </div>
                <div>
                  <p>
                    <ArrowUpRight
                      className={consensus.abstain ? styles.muted : styles.up}
                      size={20}
                    />
                    <span>
                      <strong>Constructive conditions</strong>
                      {describeFamilies(supportive)}
                      {supportive.length
                        ? " leaned supportive under the rules at publication."
                        : "."}{" "}
                      Inspect their observation dates and assumptions before
                      using them in a plan.
                    </span>
                  </p>
                  <p>
                    <ArrowDownRight
                      className={consensus.abstain ? styles.muted : styles.down}
                      size={20}
                    />
                    <span>
                      <strong>Defensive conditions</strong>
                      {describeFamilies(defensive)}
                      {defensive.length
                        ? " leaned defensive under the rules at publication."
                        : "."}{" "}
                      Disagreement is part of the setup, not an input to
                      discard.
                    </span>
                  </p>
                  <p className={styles.finePrint}>
                    {consensus.abstain &&
                      "These partial inputs do not qualify as a trade setup. "}
                    Daily, weekly and monthly views use distinct change windows.
                    Numeric return projections remain unavailable until a model
                    passes historical and prospective evaluation.
                  </p>
                </div>
              </section>
                </>}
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
                {visibleFamilies.length ? `Showing ${visibleFamilies.length} of ${FAMILIES.length} groups.` : "No matching groups."}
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
          {tab === "history" && (
            <>
              <div className={styles.sectionHeading}>
                <div>
                  <span className={styles.eyebrow}>
                    HISTORY
                  </span>
                  <h2>Past editions and results</h2>
                </div>
                <label className={styles.issueSelect}>
                  Saved edition
                  <ReaderSelect
                    value={edition.id}
                    disabled={loading}
                    onValue={value => void chooseIssue(value)}
                  >
                    {[...history].reverse().map((entry) => (
                      <option value={entry.id} key={entry.id}>
                        {date(entry.issuedAt)} · {time(entry.issuedAt)} ET
                      </option>
                    ))}
                  </ReaderSelect>
                </label>
              </div>
              {loading && <p role="status">Loading edition…</p>}
              {historyError && <p role="alert">{historyError}</p>}
              <nav className={styles.historyJumps} aria-label="In History">
                <a href="#history-results">Results</a>
                <a href="#history-editions">Editions</a>
                {!historical && horizon==="daily" && dailySettlements.length>0 && <a href="#history-settlements">Settlements</a>}
                {kibotResearch && <a href="#history-studies">ETF studies</a>}
                <a href="#history-models">Model tests</a>
              </nav>
              {pendingTargets.length > 0 && <p className={styles.pendingTargets}>
                {pendingTargets.length} {horizon} {pendingTargets.length === 1 ? "target awaits" : "targets await"} verified prices or reviewed calendar coverage for this edition.
                These are unresolved edition targets, not independent training samples.
              </p>}
              <div className={styles.historyStats} id="history-results" tabIndex={-1}>
                <div>
                  <span>As-issued editions</span>
                  <strong>{history.length}</strong>
                  <small>Immutable, source-linked snapshots</small>
                </div>
                <div>
                  <span>
                    {instrument === "MARKET"
                      ? "Instrument outcomes"
                      : "Scored outcomes"}
                  </span>
                  <strong>{cohort.resolved ?? "—"}</strong>
                  <small>
                    {performance.status === "awaiting_price_evidence"
                      ? "Requires verified future session prices"
                      : `${horizon} outcomes · ${instrument === "MARKET" ? "across five instruments" : "verified session prices"}`}
                  </small>
                </div>
                <div>
                  <span>Directional accuracy</span>
                  <strong>{pct(cohort.accuracy)}</strong>
                  <small>
                    {cohort.calls ?? "—"} {horizon} calls · {timing.ruleLabel}
                  </small>
                </div>
                <div>
                  <span>Trained model</span>
                  <strong>
                    {learning.some(
                      (item) =>
                        item.activeModelId ||
                        (item.activeModelId === undefined && item.promoted),
                    )
                      ? "Active"
                      : "Pending"}
                  </strong>
                  <small>
                    {Math.max(0, ...learning.map((item) => item.samples))}{" "}
                    resolved observations per target
                  </small>
                </div>
              </div>
              <p className={styles.finePrint}>
                {instrument === "MARKET" &&
                  "MARKET is context only; it has no scored trade. Figures above summarize this horizon across the five instrument editions. "}
                Figures and training are specific to {timing.ruleLabel}. Scoring
                uses the last edition before each session opens, including when
                the rule version changes. Earlier editions remain in the audit
                record. Model qualification requires at least 100 new,
                non-overlapping test outcomes and an uncertainty check against
                the baselines.
              </p>
              <p className={styles.finePrint}>
                This conservative gate takes time: roughly 500 daily, 2,500
                weekly or 10,500 monthly session labels before a first candidate
                can be tested (about 2, 10 or 42 trading years). Extra editions
                do not shorten that wait. Missing data can extend it. Promotion
                may never occur; unqualified projections stay withheld.
              </p>
              <div className={styles.twoColumns}>
                <section className={styles.panel} id="history-editions" tabIndex={-1}>
                  <h3>The record, exactly as it was</h3>
                  <p className={styles.muted}>
                    Each publication preserves its cutoff, observations and
                    calculation version. Later revisions cannot quietly rewrite
                    an old call.
                  </p>
                  <div className={styles.editionList}>
                    {[...history]
                      .reverse()
                      .slice(0, showAllEditions ? history.length : 5)
                      .map((entry) => (
                        <ReaderChoice
                          key={entry.id}
                          data-edition={entry.id}
                          aria-current={entry.id === edition.id ? "true" : undefined}
                          onClick={async () => {
                            if (await chooseIssue(entry.id)) {
                              setTab("morning");
                              headingRef.current?.focus({preventScroll:true});
                              window.scrollTo(0,0);
                            }
                          }}
                        >
                          <History size={17} />
                          <span>
                            {date(entry.issuedAt)} · {time(entry.issuedAt)} ET
                            <small>{entry.engineVersion}{entry.id === initial.id ? " · Latest" : ""}{entry.id === edition.id ? " · Viewing" : ""}</small>
                          </span>
                          <ChevronRight size={17} />
                        </ReaderChoice>
                      ))}
                  </div>
                  {history.length > 5 && <ReaderChoice className={styles.historyToggle} aria-expanded={showAllEditions} onClick={() => setShowAllEditions(value => !value)}>{showAllEditions ? "Show latest 5 editions" : `Show all ${history.length} editions`}</ReaderChoice>}
                </section>
                <section className={styles.panel}>
                  <h3>How improvement earns its place</h3>
                  <ol className={styles.learningSteps}>
                    <li>
                      <strong>Freeze the forecast</strong>
                      <span>
                        Inputs are preserved before the target session opens.
                      </span>
                    </li>
                    <li>
                      <strong>Wait for the outcome</strong>
                      <span>
                        Compare the next 1, 5 and 21 complete sessions, adjusted
                        for splits and distributions.
                      </span>
                    </li>
                    <li>
                      <strong>Train on the past</strong>
                      <span>
                        Chronological splits exclude labels that overlap
                        validation or test dates.
                      </span>
                    </li>
                    <li>
                      <strong>Challenge the baseline</strong>
                      <span>
                        Evaluate calibration and Brier score against a base-rate
                        model and the current model.
                      </span>
                    </li>
                    <li>
                      <strong>Promote only with evidence</strong>
                      <span>
                        Versioned candidates must improve held-out results. No
                        learning or accuracy is claimed before that.
                      </span>
                    </li>
                  </ol>
                </section>
              </div>
              {!historical && horizon === "daily" && dailySettlements.length > 0 && (
                <section className={`${styles.panel} ${styles.experiments}`} id="history-settlements" tabIndex={-1}>
                  <div className={styles.panelHead}><h3>Recent daily settlements</h3></div>
                  <div className={styles.tableScroll}>
                    <table role="table">
                      <caption>Verified prices for the last forecast before each open. Updated {datedYear(performance.generatedAt)} at {time(performance.generatedAt)} ET.</caption>
                      <thead role="rowgroup"><tr role="row">
                        <th scope="col" role="columnheader">Session and forecast</th>
                        {instrument === "MARKET" ? <>
                          <th scope="col" role="columnheader">Settled ETFs</th>
                          <th scope="col" role="columnheader">Awaiting prices</th>
                        </> : <th scope="col" role="columnheader">{instrument}</th>}
                      </tr></thead>
                      <tbody role="rowgroup">{dailySettlements.map(row => (
                        <tr key={row.session} role="row">
                          <th scope="row" role="rowheader"><a href={`/consensus/${row.edition}.json`}>{datedYear(row.session)}</a></th>
                          {instrument === "MARKET" ? <>
                            <td role="cell" data-label="Settled ETFs">{row.settled.join(", ") || "—"}</td>
                            <td role="cell" data-label="Awaiting prices">{INSTRUMENTS.filter(symbol => symbol !== "MARKET" && !row.settled.includes(symbol)).join(", ") || "—"}</td>
                          </> : <td role="cell" data-label={instrument}>{row.settled.includes(instrument) ? "Settled" : "Awaiting prices"}</td>}
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                </section>
              )}
              {!historical && <EtfPriceChecks instrument={instrument} />}
              {kibotResearch && (
                <section className={`${styles.panel} ${styles.experiments}`} id="history-studies" tabIndex={-1}>
                  <div className={styles.panelHead}>
                    <div>
                      <h3>ETF validation research</h3>
                      <p className={styles.muted}>Same-session forecast checks through {kibotResearch.through}.</p>
                    </div>
                  </div>
                  <div className={styles.tableScroll}>
                    <table role="table">
                      <caption>Each check uses the last edition before the open. Eligible inputs meet the current model’s data requirements. A forecast can still abstain.</caption>
                      <thead role="rowgroup">
                        <tr role="row">
                          <th scope="col" role="columnheader">ETF</th>
                          <th scope="col" role="columnheader">Sessions checked</th>
                          {kibotResearch.schemaVersion !== 1 && <th scope="col" role="columnheader">Sessions with eligible inputs</th>}
                          <th scope="col" role="columnheader">Forecast calls</th>
                        </tr>
                      </thead>
                      <tbody role="rowgroup">
                        {kibotResearch.daily.filter(row => instrument === "MARKET" || row.instrument === instrument).map(row => (
                          <tr key={row.instrument} role="row">
                            <th scope="row" role="rowheader">{row.instrument}</th>
                            <td role="cell" data-label="Sessions checked">{row.sessions}</td>
                            {kibotResearch.schemaVersion !== 1 && <td role="cell" data-label="Sessions with eligible inputs">{row.eligibleSessions}</td>}
                            <td role="cell" data-label="Forecast calls">{row.calls}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className={styles.tableScroll}>
                    <table role="table" className={styles.studies}>
                      <caption>Historical tests on sessions before the first public forecast. Lower Brier scores are better. Each model had to improve on the training base rate and a 50/50 forecast by more than 0.01.</caption>
                      <thead role="rowgroup">
                        <tr role="row">
                          <th scope="col" role="columnheader">Study</th>
                          <th scope="col" role="columnheader">ETF</th>
                          <th scope="col" role="columnheader">Held out / total</th>
                          <th scope="col" role="columnheader">Model Brier</th>
                          <th scope="col" role="columnheader">Comparison Brier</th>
                          <th scope="col" role="columnheader">Result</th>
                        </tr>
                      </thead>
                      <tbody role="rowgroup">
                        {kibotResearch.studies.filter(row => instrument === "MARKET" || row.instrument === instrument).map(row => (
                          <tr key={`${researchStudyFor(row).id}:${row.family}:${row.instrument}`} role="row">
                            <th scope="row" role="rowheader">
                              {researchStudyFor(row).label}
                            </th>
                            <td role="cell" data-label="ETF">{row.instrument}</td>
                            <td role="cell" data-label="Held out / total">{row.testSamples} / {row.samples}</td>
                            <td role="cell" data-label="Model Brier">{row.modelBrier.toFixed(4)}</td>
                            <td role="cell" data-label="Comparison Brier">
                              Base rate {row.baseRateBrier.toFixed(4)}
                              {"fxOnlyBrier" in row && <><br />FX only {row.fxOnlyBrier.toFixed(4)}</>}
                              {"returnOnlyBrier" in row && <><br />{row.studyId === FOMC_EVE_RESEARCH.id ? "Prior session return only" : "Same-day return only"} {row.returnOnlyBrier.toFixed(4)}</>}
                              {"ageOnlyBrier" in row && <><br />Filing age only {row.ageOnlyBrier.toFixed(4)}</>}
                              {"controlBrier" in row && <><br />{KIBOT_DATED_RESEARCH
                                .find(study => study.id === row.studyId)?.controlLabel} {row.controlBrier.toFixed(4)}</>}
                              {"coinBrier" in row && <><br />50/50 {row.coinBrier.toFixed(4)}</>}
                            </td>
                            <td role="cell" data-label="Result">
                              {row.clearedMargin ? "Passed" : "Below threshold"}
                              {"exportCoefficientSign" in row && <><br />Export coefficient {row.exportCoefficientSign}</>}
                              {"eveCoefficientSign" in row && <><br />Calendar coefficient {row.eveCoefficientSign}</>}
                              {"earningsCoefficientSign" in row && <><br />Surprise coefficient {row.earningsCoefficientSign}
                                <br />95% interval for improvement over filing age alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}</>}
                              {"studyId" in row && row.studyId === BLS_PAYROLL_RESEARCH.id && <>
                                <br />Revision coefficient {row.coefficientSign} (expected {BLS_PAYROLL_RESEARCH.expectedSign})
                                <br />95% interval for improvement over the headline alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                              </>}
                              {"nativeOnlySamples" in row && <>
                                <br />Coefficient for falling volatility {row.coefficientSign} (expected {OFR_VOLATILITY_RESEARCH.expectedSign})
                                <br />95% interval for improvement over the rest of the index {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                              </>}
                              {"deferredNativeSamples" in row && <>
                                <br />95% interval for improvement over U.S. stress alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                                <br />Adjusted p-value {row.adjustedControlP.toFixed(4)} across {row.comparisonCount} comparisons
                              </>}
                              {"test2020Samples" in row && <>
                                <br />Coefficient for greater certainty {row.coefficientSign} (expected positive)
                                <br />95% interval for improvement over vote share {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                                <br />Two-campaign test p-value {row.campaignControlP.toFixed(2)}
                              </>}
                              {"priorTechnicalTestSamples" in row && <>
                                <br />Manufacturing coefficient {row.coefficientSign} (expected positive)
                                <br />95% interval for improvement over total production alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                              </>}
                              {"priorStudyTestSessions" in row && <>
                                <br />Services coefficient {row.coefficientSign} (expected negative)
                                <br />95% interval for improvement over headline inflation alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                                <br />{row.priorStudyTestSessions} of {row.testSamples} final sessions appeared in an earlier TLT study.
                              </>}
                              {"excludedPriorDates" in row && <>
                                <br />Retail fund coefficient {row.coefficientSign} (expected positive)
                                <br />95% interval for improvement over deposits alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                                <br />{row.excludedPriorDates} previously studied sessions were excluded before fitting.
                              </>}
                              {"excludedTargetOverlap" in row && <>
                                <br />TAIL holds equity index puts, Treasuries and cash. This comparison used reconstructed 2018–19 fund prices from three sessions before each forecast.
                                <br />95% interval for improvement over SPY and IEF {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                                <br />Earlier SPY research overlapped {row.excludedTargetOverlap} target dates and {row.excludedInputOverlap} additional input dates. Both groups were excluded.
                                <br /><a href={TAIL_RISK_RESEARCH.prospectus} target="_blank" rel="noopener noreferrer">Cambria prospectus</a>
                                {" · "}<a href={TAIL_RISK_RESEARCH.prices} target="_blank" rel="noopener noreferrer">Kibot price history</a>
                              </>}
                              {"strictBeforeCutoff" in row && <><br />{row.strictBeforeCutoff} dates have a verified pre-open receipt</>}
                              {"testRateChanges" in row && <>
                                <br />The Bank of Canada changed its rate at {row.testRateChanges} of the {row.testSamples} held-out decisions.
                                <br />95% interval for improvement over prior rate changes {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                                <br /><a href={BOC_DECISION_RESEARCH.source}>Bank of Canada policy rates</a>
                                {" · "}<a href={BOC_DECISION_RESEARCH.usControl}>Federal Reserve policy rates</a>
                              </>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {kibotResearch.schemaVersion >= 3 && (instrument === "MARKET" || instrument === "DIA") && (
                    <p className={styles.muted}>
                      The DIA study tested whether the monthly change in U.S. exports added predictive value beyond the euro–dollar rate.
                      It used the first 7:48 a.m. New York cutoff after publication and excluded shortened sessions. Passing also required a positive export
                      coefficient and an improvement of more than 0.01 over FX alone. These historical dates overlap earlier studies.{" "}
                      <a href={FT900_RESEARCH.census} target="_blank" rel="noopener noreferrer">U.S. Census Bureau and BEA trade releases</a>
                      {" · "}<a href={FT900_RESEARCH.ecb} target="_blank" rel="noopener noreferrer">ECB exchange rates</a>
                    </p>
                  )}
                  {kibotResearch.schemaVersion >= 4 && (instrument === "MARKET" || instrument === "SPY") && (
                    <p className={styles.muted}>
                      The SPY study tested whether the close’s position within a full New York calendar day’s trading range added
                      information beyond that day’s open-to-close return. The outcome was a later regular session’s direction.
                      Historical 2025 bars were retrieved in 2026. The replay applied the provider’s delivery delay and reused dates
                      from earlier studies. Passing required a positive close-location coefficient and a Brier improvement greater than
                      0.01 against each comparison.{" "}
                      <a href={SPY_CLOSE_LOCATION_RESEARCH.bars} target="_blank" rel="noopener noreferrer">Market History bar definitions</a>
                      {" · "}<a href={SPY_CLOSE_LOCATION_RESEARCH.delivery} target="_blank" rel="noopener noreferrer">Delivery schedule</a>
                      {" · "}<a href={SPY_CLOSE_LOCATION_RESEARCH.terms} target="_blank" rel="noopener noreferrer">Source terms</a>
                    </p>
                  )}
                  {fomcEve && (instrument === "MARKET" || instrument === "SPY") && (
                    <p className={styles.muted}>
                      The Fed calendar study paired the session before each originally scheduled decision with the same weekday
                      one week earlier, using schedules the Fed announced the year before. The final test covered {fomcEve.testSamples} sessions,
                      including {fomcEve.testEves} meeting eves. The comparison used the preceding session’s return. Some test dates also appear in earlier SPY research.
                      {" "}<a href={FOMC_EVE_RESEARCH.schedule} target="_blank" rel="noopener noreferrer">Original Fed schedule</a>
                      {" · "}<a href={FOMC_EVE_RESEARCH.paper} target="_blank" rel="noopener noreferrer">New York Fed research</a>
                    </p>
                  )}
                  {kibotResearch.schemaVersion >= 6 && (instrument === "MARKET" || instrument === "QQQ") && (
                    <p className={styles.muted}>
                      The QQQ study compared AMD, NVIDIA and Texas Instruments revenue with each company’s earlier guidance midpoint.
                      The target was the first session after all required filing dates. Shortened sessions were excluded and overlapping releases
                      counted once. The comparison used time since the announcement. These three semiconductor companies were selected
                      for source availability. Eleven of the final 25 dates also appeared in the older QQQ momentum test.{" "}
                      <a href={QQQ_ISSUER_GUIDANCE_RESEARCH.sec} target="_blank" rel="noopener noreferrer">Original SEC filings</a>
                      {" · "}<a href={QQQ_ISSUER_GUIDANCE_RESEARCH.timing} target="_blank" rel="noopener noreferrer">EDGAR release timing</a>
                    </p>
                  )}
                  {kibotResearch.schemaVersion >= 7 && (instrument === "MARKET" || instrument === "TLT") && (
                    <p className={styles.muted}>
                      The TLT study followed 126 original monthly Treasury releases. It tested whether foreign demand for Treasury
                      bonds and notes added information beyond demand for other U.S. securities and the 2023 reporting change.{" "}
                      <a href={TIC_TREASURY_RESEARCH.source}>Treasury release times</a>
                    </p>
                  )}
                  {kibotResearch.schemaVersion >= 7 && (instrument === "MARKET" || instrument === "SPY") && (
                    <p className={styles.muted}>
                      The retail study followed the final full reporting week of each month for the same Schwab investor share class.
                      Its comparison used the fund’s yield. The volatility study compared the two nearest monthly VIX futures against
                      the second contract alone. Both settlements matched the exchange on all 247 reconstructed dates. Four dates
                      also had an independently dated copy before the next 8 a.m. cutoff.{" "}
                      <a href={SWVXX_FLOW_RESEARCH.source}>SEC fund filings</a>
                      {" · "}<a href={VX_CURVE_RESEARCH.source}>Futures settlement data</a>
                    </p>
                  )}
                  {kibotResearch.schemaVersion >= 8 && (instrument === "MARKET" || instrument === "TLT") && (
                    <p className={styles.muted}>
                      The payroll study used original 8:30 a.m. Eastern employment reports. It tested whether revisions to the
                      previous two months added information about TLT’s open-to-close direction on the next trading day,
                      beyond the newly reported change in payrolls. January benchmark reports and shortened target sessions were excluded.{" "}
                      <a href={BLS_PAYROLL_RESEARCH.source}>Bureau of Labor Statistics employment reports</a>
                    </p>
                  )}
                  {ofrStudy && (instrument === "MARKET" || instrument === "SPY") && (
                    <p className={styles.muted}>
                      The Office of Financial Research study tested whether falling volatility predicted SPY’s next full-session direction.
                      Official files archived before the forecast cutoff supplied {ofrStudy.nativeOnlySamples} eligible dates, below the 120 needed for that test.
                      The separately registered comparison used {ofrStudy.nativeSamples} dates from original files and {ofrStudy.mirrorSamples} from
                      timestamped copies, rounding all inputs to four decimals. The interval describes uncertainty in the comparison.{" "}
                      <a href={OFR_VOLATILITY_RESEARCH.source}>OFR Financial Stress Index</a>
                      {" · "}<a href={OFR_VOLATILITY_RESEARCH.archive}>Library of Congress archive</a>
                      {" · "}<a href={OFR_VOLATILITY_RESEARCH.mirror}>Four-decimal archive</a>
                    </p>
                  )}
                  {electionStudy && (instrument === "MARKET" || instrument === "SPY") && (
                    <p className={styles.muted}>
                      The Iowa Electronic Markets contracts priced the U.S. presidential popular vote. The study tested whether
                      greater certainty about its winner helped predict SPY’s next full session beyond the expected vote-share margin.
                      Both parties’ contracts traded in both markets on every included date. The two held-out campaigns contributed
                      {" "}{electionStudy.test2020Samples} SPY sessions for 2020 and {electionStudy.test2024Samples} for 2024.
                      The interval describes variation within those campaigns.{" "}
                      <a href={IEM_ELECTION_RESEARCH.olderData}>Iowa historical election data</a>
                      {" · "}<a href={IEM_ELECTION_RESEARCH.recentData}>Iowa 2024 election data</a>
                    </p>
                  )}
                  {manufacturingStudy && (instrument === "MARKET" || instrument === "DIA") && (
                    <p className={styles.muted}>
                      The Federal Reserve manufacturing study tested DIA’s open-to-close direction on the next full session.
                      Of {manufacturingStudy.monthlyReleases} original releases, {manufacturingStudy.unconfirmedClocks} had unconfirmed time zones
                      and one had two preliminary months. The earlier DIA technical study used {manufacturingStudy.priorTechnicalTestSamples} of
                      the {manufacturingStudy.testSamples} held-out dates. The interval describes uncertainty in the comparison.{" "}
                      <a href={G17_MANUFACTURING_RESEARCH.source}>Federal Reserve monthly reports</a>
                      {" · "}<a href={G17_MANUFACTURING_RESEARCH.vintages}>Original growth estimates</a>
                    </p>
                  )}
                  {geographicStudy && (instrument === "MARKET" || instrument === "DIA") && (
                    <p className={styles.muted}>
                      The regional stress test asked whether a fall in financial stress outside the U.S. helped predict a positive DIA session.
                      It used {geographicStudy.nativeSamples} original Treasury observations and {geographicStudy.mirrorSamples} timestamped copies.
                      The study held {geographicStudy.deferredNativeSamples} early original releases until two federal business days had elapsed
                      since the observation.{" "}
                      <a href={OFR_GEOGRAPHIC_RESEARCH.source}>Treasury regional stress measures</a>
                      {" · "}<a href={OFR_GEOGRAPHIC_RESEARCH.archive}>Archived Treasury releases</a>
                    </p>
                  )}
                  <a className={layout.inspectLink} href={kibotResearch.source} target="_blank" rel="noopener noreferrer">
                    Kibot research data terms <ExternalLink size={13} />
                  </a>
                </section>
              )}
              <section className={`${styles.panel} ${styles.experiments}`} id="history-models" tabIndex={-1}>
                <div className={styles.panelHead}>
                  <div>
                    <span className={styles.eyebrow}>
                      REAL DATA · HISTORICAL RECONSTRUCTION
                    </span>
                    <h3>The first models had to prove themselves.</h3>
                  </div>
                  <span className={styles.status}>
                    {
                      experiments.experiments.filter(
                        (item) => item.baselineBeaten,
                      ).length
                    }{" "}
                    / {experiments.experiments.length} cleared the gate
                  </span>
                </div>
                <p className={styles.muted}>
                  Nine currency models were trained on ECB reference-rate
                  history using momentum, RSI, volatility and moving-average
                  distance. None cleared the required improvement over the
                  baselines. These experiments are separate from the prospective
                  daily-consensus record.
                </p>
                <div className={styles.tableScroll}>
                  <table role="table">
                    <caption>
                      Chronological holdout results. Brier score measures
                      probability error; lower is better.
                    </caption>
                    <thead role="rowgroup">
                      <tr role="row">
                        <th scope="col" role="columnheader">Currency</th>
                        <th scope="col" role="columnheader">Horizon</th>
                        <th scope="col" role="columnheader">Test samples</th>
                        <th scope="col" role="columnheader">Model error</th>
                        <th scope="col" role="columnheader">Base-rate error</th>
                        <th scope="col" role="columnheader">Decision</th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {experiments.experiments.map((item) => (
                        <tr key={item.id} role="row">
                          <th scope="row" role="rowheader">{item.instrument}</th>
                          <td role="cell" data-label="Horizon">{item.horizon}</td>
                          <td role="cell" data-label="Test samples">{item.testSamples ?? "—"}</td>
                          <td role="cell" data-label="Model error">{item.candidateBrier?.toFixed(4) ?? "—"}</td>
                          <td role="cell" data-label="Base-rate error">{item.baseRateBrier?.toFixed(4) ?? "—"}</td>
                          <td role="cell" data-label="Decision">
                            {item.baselineBeaten
                              ? "Shadow evaluation required"
                              : "Not promoted"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className={styles.finePrint}>{experiments.note}</p>
                <a
                  className={layout.inspectLink}
                  href={experiments.source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Source: European Central Bank <ExternalLink size={13} />
                </a>
              </section>
            </>
          )}
        </section>
      </main>
      <PublicationFooter />
      {snapshot && <SourceDrawer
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
