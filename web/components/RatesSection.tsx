"use client";

import { ArrowUpRight, ExternalLink } from "lucide-react";
import { effectiveStatus } from "@/lib/consensus/engine";
import type { Family, Signal, Snapshot } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import { taiwanDataCredit, taiwanReturnCredit, TAIWAN_DATED_NOTICE, TAIWAN_LICENSE_URL, TAIWAN_OPEN_DATA_NOTICE, TAIWAN_TRANSFORM_NOTICE } from "@/lib/consensus/taiwan-attribution";
import { number, date, datedYear, Sparkline } from "./MorningDisplay";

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

export default function RatesSection({ snapshot, current, reference, setFamily }: {
  snapshot: Snapshot;
  current: Signal[];
  reference: string;
  setFamily: (family: Family) => void;
}) {
  const signals = snapshot.signals;
  const fx = signals.filter(
    (signal) => signal.id.startsWith("fx-") && signal.series.length,
  );
  return <>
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
  </>;
}
