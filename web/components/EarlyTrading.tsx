import type { Signal } from "@/lib/consensus/types";
import styles from "./EarlyTrading.module.css";

const funds = ["SPY", "QQQ", "IWM", "DIA", "TLT"];
const pct = new Intl.NumberFormat("en-US", {
  style: "percent",
  signDisplay: "exceptZero",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** All values come from the five archived source rows. No request on the client. */
export default function EarlyTrading({ signals, date }: {signals: Signal[]; date: string}) {
  const rows = funds.flatMap(fund => {
    const s = signals.find(r => r.id === "morning-tape-" + fund && r.status === "available" &&
      r.metrics.length === 7 && r.metrics[0].date === date);
    if (!s) return [];
    const [gap, move, width, share] = s.metrics.map(m => m.value);
    return [{ fund, gap, move, width, share }];
  });
  if (rows.length < 4) return null;
  return <div className={styles.wrap}>
    <table className={styles.table}>
      <caption>Early trading · 4 to 7 a.m. ET</caption>
      <thead>
        <tr>
          <th scope="col">ETF</th>
          <th scope="col">Gap</th>
          <th scope="col">Move</th>
          <th scope="col">Range</th>
          <th scope="col">6–7 a.m.<br />volume</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({fund,gap,move,width,share}) =>
          <tr key={fund} className={fund === "TLT" ? styles.bond : undefined}>
            <th scope="row">{fund}</th>
            <td>{pct.format(gap / 100)}</td>
            <td>{pct.format(move / 100)}</td>
            <td>{width.toFixed(1)}%</td>
            <td>{share}%</td>
          </tr>
        )}
      </tbody>
    </table>
    <p>The gap compares the first trade with the previous close. Move and range use the first trade as their base. The last column shows the share of reported volume in the final hour.{rows.length === 5 && " TLT is shown separately from equity breadth."}</p>
  </div>;
}
