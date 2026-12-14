import type { earlyTradingRows } from "@/lib/consensus/early-trading-rows";
import styles from "./EarlyTrading.module.css";

const pct = new Intl.NumberFormat("en-US", {
  style: "percent",
  signDisplay: "exceptZero",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Only as-issued metrics. No new quote or early-session aggregate is calculated here. */
export default function EarlyTrading({ panel, date }: {
  panel: ReturnType<typeof earlyTradingRows>;
  date: string;
}) {
  const { rows, missing } = panel;
  if (!rows.length) return null;
  const day = new Date(date + "T12:00:00Z").toLocaleDateString("en-US", {
    timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
  });
  return <div className={styles.wrap}>
    <table className={styles.table}>
      <caption>Early trading · {day} · 4 to 7 a.m. ET</caption>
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
    {missing.length > 0 && <p>Missing from the equity comparison · {missing.join(", ")}. All four equity ETFs must qualify before a market total is available.</p>}
    <p>The gap compares the first trade with the previous close. Move and range use the first trade as their base. The last column shows the share of reported volume in the final hour.{rows.some(row => row.fund === "TLT") && " TLT is shown separately from equity breadth."}</p>
  </div>;
}
