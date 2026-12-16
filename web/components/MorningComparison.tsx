import { localDateLabel } from "@/lib/date-format";
import { RANGE_FUNDS } from "@/lib/consensus/regular-session-range";
import type { MatchedHour, PreopenHours } from "@/lib/consensus/matched-hour";
import type { Instrument } from "@/lib/consensus/types";
import { SentiSenseNotice } from "./SentiSenseNotice";
import styles from "./SessionReturns.module.css";

const change = (bp:number) => (bp > 0 ? "+" : bp < 0 ? "−" : "") + (Math.abs(bp) / 100).toFixed(2) + "%";
const multiple = (n:number) => n ? (n / 100).toFixed(2) + "×" : "<0.01×";

const intervals = ["4–5", "5–6", "6–7"];

export function PreopenBreakdown({ rows, instrument }: { rows?: PreopenHours[]; instrument: Instrument }) {
  const entries = rows?.filter(r => instrument === "MARKET" || r.fund === instrument);
  if (!entries?.length) return null;
  const {session} = entries[0];
  const missing = instrument === "MARKET" ? RANGE_FUNDS.filter(f => !entries.some(r => r.fund === f)) : [];
  const incomplete = entries.some(r => r.movesBp.includes(null));
  const max = Math.max(1, ...entries.flatMap(row => row.movesBp.map(bp => Math.abs(bp ?? 0))));
  return <section className={styles.block} aria-label="Early trading by hour">
    <header>
      <h3>Early trading by hour</h3>
      <time dateTime={session}>{localDateLabel(session)}</time>
    </header>
    <p>Each column shows how the fund moved during that hour, starting at 4 a.m. ET.</p>
    <table aria-label="Fund moves by hour before the open">
      <thead><tr>
        <th scope="col">Fund</th>
        {intervals.map(hour => <th key={hour} scope="col">{hour} a.m.</th>)}
      </tr></thead>
      <tbody>{entries.map(row => <tr key={row.fund} className={row.fund === "TLT" ? styles.bond : undefined}>
        <th scope="row">{row.fund}</th>
        {row.movesBp.map((bp,i) => bp === null ?
          <td key={i} aria-label="Incomplete hour">—</td> :
          <td key={i} data-sign={Math.sign(bp)}>
            <span className={styles.moveCell}>{change(bp)}
              <span className={styles.scale} aria-hidden="true">
                <span style={{width: (Math.abs(bp) * 50 / max) + "%", [bp < 0 ? "right" : "left"]: "50%"}} />
              </span>
            </span>
          </td>)}
      </tr>)}</tbody>
    </table>
    {incomplete && <p>A dash means at least one 15-minute interval was missing.</p>}
    {missing.length > 0 && <p>No complete hour verified for {missing.join(", ")}.</p>}
    <details>
      <summary>How to read the moves</summary>
      <p>Each hour runs from the opening trade in its first quarter to the closing trade in its fourth. The bars share a scale, with declines to the left of zero and gains to the right. Price changes between one hour’s last trade and the next hour’s first trade are excluded.</p>
      <p>We check four consecutive 15-minute intervals from a <a href="https://sentisense.ai/docs/api/stocks/#get-chart">SentiSense chart</a>. These figures exclude the overnight gap and carry no vote.</p>
      <SentiSenseNotice />
    </details>
  </section>;
}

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
