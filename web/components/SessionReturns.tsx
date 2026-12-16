import type { RegularComparison } from "@/lib/consensus/regular-comparison";
import type { Signal } from "@/lib/consensus/types";
import styles from "./SessionReturns.module.css";

const fmt = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toFixed(1) + "%";
const names = ["open to close", "one session", "five sessions", "twenty sessions", "daily volatility"];
const list = new Intl.ListFormat("en");

type Props = {
  comparisons: RegularComparison[];
  charts: Signal[];
  signals: Signal[];
  session: string;
};

export default function SessionReturns({ comparisons, charts, signals, session }: Props) {
  const rows = comparisons.flatMap(row => {
    const c = charts.find(s => s.instruments[0] === row.fund && s.metrics[0].date === row.session);
    if (!c) return [];
    const values = [row.openToClose, row.oneSession, row.fiveSessions, c.metrics[2].value, c.metrics[3].value];
    const alt = signals.find(s => s.id === "firstrate-technical-" + row.fund &&
      s.status === "available" && s.metrics[0]?.date === row.session);
    const differences = alt?.metrics.flatMap((m, i) => m.value === values[i] ? [] :
      [names[i] + " " + fmt(values[i]) + " vs. " + fmt(m.value)]) ?? [];
    return [{ ...row, values, alt, differences }];
  });
  if (!rows.length) return null;
  const hour = rows.filter(r => !r.firstHourMoveAgrees).map(r => r.fund);
  const differences = rows.filter(r => r.differences.length);
  return <section aria-label="Regular-session returns" className={styles.block}>
    <header>
      <h3>Regular-session returns</h3>
      <time dateTime={rows[0].session}>{session}</time>
    </header>
    <table aria-label="ETF returns by holding period">
      <thead><tr>
        <th scope="col">Fund</th><th scope="col">Open <span>to close</span></th>
        <th scope="col">1 day</th><th scope="col">5 days</th><th scope="col">20 days</th>
      </tr></thead>
      <tbody>{rows.map(r => <tr key={r.fund} className={r.fund === "TLT" ? styles.bond : undefined}>
        <th scope="row">{r.fund}</th>
        {r.values.slice(0, 4).map((v, i) => <td key={i} data-sign={Math.sign(v)}>{fmt(v)}</td>)}
      </tr>)}</tbody>
    </table>
    <p>Open to close excludes the overnight move. The other columns compare closes over trading days and include cash distributions.</p>
    <details>
      <summary>{hour.length || differences.length ? "Where the feeds differ" : "How we checked the returns"}</summary>
      <p>We use <a href={charts[0].source.url}>Market History</a> for every return. We checked the last session against all 26 quarter-hours from <a href="https://sentisense.ai/docs/api/stocks/#get-chart">SentiSense</a>. Highs, lows and closes matched for the first hour and full session. Both feeds gave the same rounded opening range and open-to-close return.</p>
      {hour.length > 0 && <p>For {list.format(hour)}, the first-hour return rounded differently. We omit that return.</p>}
      {differences.length > 0 && <>
        <p>Where the other technical readings differ, Market History appears first and FirstRate Data second. Opening and closing trades can vary by feed.</p>
        {differences.map(r => <p key={r.fund}><a href={r.alt!.source.url}>{r.fund}</a> · {r.differences.join(" · ")}</p>)}
      </>}
      <p>These are completed moves. Forecasts use a separate review of trade and auction records.</p>
    </details>
  </section>;
}
