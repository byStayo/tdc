import type { earlyTradingRows } from "@/lib/consensus/early-trading-rows";
import styles from "./EarlyTrading.module.css";
import type { MorningDistribution } from "@/lib/consensus/morning-distributions";
import { dateLabel } from "@/lib/date-format";

const pct = new Intl.NumberFormat("en-US", {
  style: "percent",
  signDisplay: "exceptZero",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const issuer = {
  SPY: "https://www.ssga.com/us/en/intermediary/etfs/state-street-spdr-sp-500-etf-trust-spy",
  QQQ: "https://www.invesco.com/qqq-etf/en/about.html",
  IWM: "https://www.ishares.com/us/products/239710/ishares-russell-2000-etf",
  DIA: "https://www.ssga.com/us/en/intermediary/etfs/spdr-dow-jones-industrial-average-etf-trust-dia",
  TLT: "https://www.ishares.com/us/products/239454/ishares-20-year-treasury-bond-etf",
};

export function DividendGap({ reading }: { reading: MorningDistribution }) {
  const { fund, gapAfterCash, session, pay } = reading;
  return <p className={styles.cash} data-distribution={fund}>
    <strong>{fund} · Ex-dividend <time dateTime={session}>{dateLabel(session)}</time></strong>{" "}
    The gap was <b>{pct.format(gapAfterCash / 100)}</b> after subtracting the payment per share
    from the previous close. This comparison assumes no split.{" "}
    <a href={issuer[fund]} target="_blank" rel="noopener noreferrer">Payable <time dateTime={pay}>{dateLabel(pay)}</time></a>
  </p>;
}

/** Only as-issued metrics. No new quote or early-session aggregate is calculated here. */
export default function EarlyTrading({ panel, date, distributions }: {
  distributions?: MorningDistribution[];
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
    {distributions?.map(reading => reading.session === date && rows.some(r => r.fund === reading.fund)
      ? <DividendGap key={reading.fund} reading={reading} /> : null)}
    {missing.length > 0 && <p>Missing from the equity comparison · {missing.join(", ")}. All four equity ETFs must qualify before a market total is available.</p>}
    <p>The gap compares the first trade with the previous close. Move and range use the first trade as their base. The last column shows the share of reported volume in the final hour.{rows.some(row => row.fund === "TLT") && " TLT is shown separately from equity breadth."}</p>
  </div>;
}
