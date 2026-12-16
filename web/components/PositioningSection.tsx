"use client";

import { easternTime as time } from "@/lib/date-format";
import { ArrowUpRight, ExternalLink } from "lucide-react";
import { BOC_SURVEY_ID } from "@/lib/consensus/boc-survey";
import { policyReadings } from "@/lib/consensus/policy";
import { effectiveStatus } from "@/lib/consensus/engine";
import { currentOptionActivity } from "@/lib/consensus/option-activity-clock";
import type { Family, Instrument, Signal, Snapshot } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import { SentiSenseNotice } from "./SentiSenseNotice";
import { combinedReportUrl } from "@/lib/consensus/option-report-url";
import { number, date, datedYear, Sparkline, Divergence } from "./MorningDisplay";
import OptionGroups from "./OptionGroups";
import OptionMovePanel from "./OptionMovePanel";
import InstitutionalHoldings from "./InstitutionalHoldings";
import EuroPrivateEquity from "./EuroPrivateEquity";
import PrivateCreditContext from "./PrivateCreditContext";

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

export default function PositioningSection({ snapshot, current, available, instrument, reference, setFamily }: {
  snapshot: Snapshot;
  current: Signal[];
  available: Signal[];
  instrument: Instrument;
  reference: string;
  setFamily: (family: Family) => void;
}) {
  const signals = snapshot.signals;
  const moveRows = signals.filter(s=>s.id.startsWith("etf-implied-moves-") &&
    (instrument==="MARKET"||s.instruments.includes(instrument)));
  const institutions = current.filter(
    (signal) => signal.id.startsWith("cftc-") && signal.metrics.length,
  );
  return <>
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
    {moveRows.length>0 && <OptionMovePanel key={snapshot.id+instrument} rows={moveRows}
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
  </>;
}
