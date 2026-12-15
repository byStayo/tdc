import { HOUR_PREFIX, HOUR_SOURCE } from "@/lib/consensus/prior-hour-labels";
import { RANGE_FUNDS } from "@/lib/consensus/regular-session-range";
import type { Instrument, Signal } from "@/lib/consensus/types";
import { localDateLabel } from "@/lib/date-format";
import { SentiSenseNotice } from "./SentiSenseNotice";
import table from "./SessionReturns.module.css";
import styles from "./PriorHours.module.css";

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
    return [{ fund, date, before: before?.metrics[0].value, first: regular.metrics[0].value, last: regular.metrics[1].value }];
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
      <summary>How to read the counts</summary>
      <p>Each interval gets the same weight. A single large drop can outweigh three small gains.
        The counts describe the prior session and carry no forecast weight.</p>
      <p>Calculated by The Daily Consensus from split-adjusted <a href={HOUR_SOURCE}>SentiSense charts</a>.
        We require the full regular session and check the preceding hour separately.</p>
      <SentiSenseNotice />
    </details>
  </section>;
}
