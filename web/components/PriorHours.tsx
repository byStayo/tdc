import { HOUR_PREFIX, HOUR_SOURCE } from "@/lib/consensus/prior-hour-labels";
import { RANGE_FUNDS } from "@/lib/consensus/regular-session-range";
import type { Instrument, Signal } from "@/lib/consensus/types";
import { localDateLabel } from "@/lib/date-format";
import { SentiSenseNotice } from "./SentiSenseNotice";
import table from "./SessionReturns.module.css";
import styles from "./PriorHours.module.css";

function Direction({ value }: { value?: number }) {
  if (value === undefined) return <td aria-label="Window unavailable">—</td>;
  return <td data-sign={value}>{value > 0 ? "Up" : value < 0 ? "Down" : "Flat"}</td>;
}

function IntervalCount({ count }: { count?: number }) {
  if (count === undefined) return <td aria-label="Incomplete hour">—</td>;
  return <td aria-label={count + " of 4 intervals rose"}>
    <span className={styles.value}>
      <span className={styles.bar} aria-hidden="true">
        {[0, 1, 2, 3].map(i => <i key={i} data-up={i < count} />)}
      </span>
      {count}
    </span>
  </td>;
}

/** Dated comparison as issued, even after the next bell. */
export default function PriorHours({ signals, instrument }: { signals: Signal[]; instrument: Instrument }) {
  const rows = RANGE_FUNDS.flatMap(fund => {
    if (instrument !== "MARKET" && instrument !== fund) return [];
    const regular = signals.find(s => s.id === HOUR_PREFIX + "regular-" + fund);
    if (!regular || regular.status !== "available") return [];
    const date = regular.metrics[0].date;
    const before = signals.find(s => s.id === HOUR_PREFIX + "before-" + fund &&
      s.status === "available" && s.metrics[0].date === date);
    return [{
      fund, date, before: before?.metrics[0].value, first: regular.metrics[0].value, last: regular.metrics[1].value,
      premarket: before?.metrics.find(m => m.label === "Window direction")?.value,
      intervals: before?.metrics.find(m => m.label === "Reported intervals")?.value,
      direction: regular.metrics.find(m => m.label === "Window direction")?.value,
    }];
  });
  if (!rows.length) return null;
  const date = rows[0].date;
  return <section className={table.block} aria-label="Rising intervals by hour">
    <header>
      <h3>Rising 15-minute intervals</h3>
      <time dateTime={date}>{localDateLabel(date)}</time>
    </header>
    <p>Each hour has four intervals. A rise counts when an interval ends above its own opening price.</p>
    <table className={styles.hours} aria-label="Rising intervals out of four">
      <thead><tr>
        <th scope="col">Fund</th>
        <th scope="col">Before <span>open</span></th>
        <th scope="col">First <span>hour</span></th>
        <th scope="col">Last <span>hour</span></th>
      </tr></thead>
      <tbody>{rows.map(r => <tr key={r.fund} className={r.fund === "TLT" ? table.bond : undefined}>
        <th scope="row">{r.fund}</th>
        <IntervalCount count={r.before} />
        <IntervalCount count={r.first} />
        <IntervalCount count={r.last} />
      </tr>)}</tbody>
    </table>
    <p className={styles.times}>New York time · <span>8:30–9:30 a.m.</span>, <span>9:30–10:30 a.m.</span> and <span>3–4 p.m.</span>
      {rows.some(r => r.before === undefined) && " A dash means the hour is incomplete."}</p>
    <details>
      <summary>Compare with the full session</summary>
      <p>Each interval gets the same weight. A single large drop can outweigh three small gains.
        The counts describe the prior session and carry no forecast weight.</p>
      <table className={styles.moves} aria-label="Direction across the prior session">
        <thead><tr>
          <th scope="col">Fund</th>
          <th scope="col">4–9:30 <span>a.m.</span></th>
          <th scope="col">Intervals <span>reported</span></th>
          <th scope="col">Regular <span>session</span></th>
        </tr></thead>
        <tbody>{rows.map(r => <tr key={r.fund} className={r.fund === "TLT" ? table.bond : undefined}>
          <th scope="row">{r.fund}</th>
          <Direction value={r.premarket} />
          <td>{r.intervals === undefined ? "—" : r.intervals + " / 22"}</td>
          <Direction value={r.direction} />
        </tr>)}</tbody>
      </table>
      <p>Before the open, we compare the first and last trades reported from 4 to 9:30 a.m. ET
        and round the change to 0.1%. The count shows how many 15-minute intervals had trades.
        We skip gaps and show a dash if either end, an entire hour or part of the final hour is missing.</p>
      <p>The regular session compares the opening and closing trades across all 26 intervals.</p>
      <p>Calculated by The Daily Consensus from split-adjusted <a href={HOUR_SOURCE}>SentiSense charts</a>.</p>
      <SentiSenseNotice />
    </details>
  </section>;
}
