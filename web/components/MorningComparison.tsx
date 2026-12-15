import { localDateLabel } from "@/lib/date-format";
import { RANGE_FUNDS } from "@/lib/consensus/regular-session-range";
import type { MatchedHour } from "@/lib/consensus/matched-hour";
import type { Instrument } from "@/lib/consensus/types";
import { SentiSenseNotice } from "./SentiSenseNotice";
import styles from "./SessionReturns.module.css";

const change = (bp:number) => (bp > 0 ? "+" : bp < 0 ? "−" : "") + (Math.abs(bp) / 100).toFixed(2) + "%";
const multiple = (n:number) => n ? (n / 100).toFixed(2) + "×" : "<0.01×";

export default function MorningComparison({ rows, instrument }: { rows?: MatchedHour[]; instrument: Instrument }) {
  const entries = rows?.filter(r => instrument === "MARKET" || r.fund === instrument);
  if (!entries?.length) return null;
  const {session, previous} = entries[0];
  const missing = instrument === "MARKET" ? RANGE_FUNDS.filter(f => !entries.some(r => r.fund === f)) : [];
  return <section className={styles.block} aria-label="Morning comparison">
    <header>
      <h3>Trading from 6 to 7 a.m. ET</h3>
      <time dateTime={session}>{localDateLabel(session)}</time>
    </header>
    <p>The dates show each fund’s move during that hour. Volume compares {localDateLabel(session,true)} with {localDateLabel(previous,true)}.</p>
    <table aria-label="Early trading at the same hour">
      <thead><tr>
        <th scope="col">Fund</th>
        <th scope="col" aria-label={localDateLabel(previous)}>{localDateLabel(previous,true)}</th>
        <th scope="col" aria-label={localDateLabel(session)}>{localDateLabel(session,true)}</th>
        <th scope="col">Volume</th>
      </tr></thead>
      <tbody>{entries.map(row => <tr key={row.fund} className={row.fund === "TLT" ? styles.bond : undefined}>
        <th scope="row">{row.fund}</th>
        {row.previousMoveBp === null ? <td aria-label="Incomplete prior hour">—</td> :
          <td data-sign={Math.sign(row.previousMoveBp)}>{change(row.previousMoveBp)}</td>}
        <td data-sign={Math.sign(row.moveBp)}>{change(row.moveBp)}</td>
        {row.volumeHundredths === null ? <td aria-label="Volume comparison unavailable">—</td> :
          <td>{multiple(row.volumeHundredths)}</td>}
      </tr>)}</tbody>
    </table>
    {missing.length > 0 && <p>No verified reading for {missing.join(", ")} during the latest hour.</p>}
    {entries.some(r => r.previousMoveBp === null) && <p>A dash means the earlier hour was incomplete.</p>}
    <details>
      <summary>How the hours compare</summary>
      <p>We need four consecutive 15-minute intervals in each hour. We measure from the first interval’s open to the last interval’s close. A volume of 2.00× means twice as many shares traded as in the same hour of the previous session.</p>
      <p>These calculations use split-adjusted <a href="https://sentisense.ai/docs/api/stocks/#get-chart">SentiSense charts</a>. They exclude the overnight gap and carry no forecast weight.</p>
      <SentiSenseNotice />
    </details>
  </section>;
}
