"use client";

import { easternTime as time } from "@/lib/date-format";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { effectiveStatus } from "@/lib/consensus/engine";
import type { Catalyst, Family, Instrument, Signal, Snapshot } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import { number, date, datedYear, names } from "./MorningDisplay";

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

export default function EventsSection({ snapshot, instrument, reference, scheduled, available, setFamily }: {
  snapshot: Snapshot;
  instrument: Instrument;
  reference: string;
  scheduled: Catalyst[];
  available: Signal[];
  setFamily: (family: Family) => void;
}) {
  return <>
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
  </>;
}
