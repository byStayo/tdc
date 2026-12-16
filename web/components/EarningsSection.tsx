"use client";

import { easternTime as time } from "@/lib/date-format";
import { ArrowUpRight, Info } from "lucide-react";
import type { NewsPulse } from "@/lib/consensus/news";
import type { Family, Instrument, Signal, Snapshot } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import { number, date, Sparkline } from "./MorningDisplay";
import ReportedEpsComparison from "./ReportedEpsComparison";
import GuidancePanel from "./GuidancePanel";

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

export default function EarningsSection({ snapshot, instrument, current, reference, setFamily }: {
  snapshot: Snapshot;
  instrument: Instrument;
  current: Signal[];
  reference: string;
  setFamily: (family: Family) => void;
}) {
  const reported = current.filter(
    (signal) => signal.id.startsWith("earnings-") && signal.metrics.length,
  );
  return <>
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
  </>;
}
