import type { Signal } from "@/lib/consensus/types";
import { effectiveStatus } from "@/lib/consensus/engine";
import styles from "./MorningBoard.module.css";

const period = (d: string) => new Intl.DateTimeFormat("en-US", {
  month: "short", year: "numeric", timeZone: "UTC"
}).format(new Date(d));
const signed = (n: number) => (n < 0 ? "−" : n > 0 ? "+" : "") + Math.abs(n).toLocaleString("en-US");

// C and S capture direct switches between TSP options. The rest of the plan
// is needed for reconciliation but is not attributed to US equities.
export default function FederalTransfers({ signal, now }: { signal: Signal; now: string }) {
  if (signal.metrics.length !== 9 || signal.series.length !== 3) return null;
  const stale = effectiveStatus(signal, now) === "stale";
  const periods = signal.series.map(({ date, value }, i) => {
    const [large, other] = signal.metrics.slice(7 - 3 * i, 9 - 3 * i);
    return { date, value, large: large.value, other: other.value };
  });
  const maximum = Math.max(1, ...periods.map(row => Math.abs(row.value)));
  const total = periods.reduce((sum, row) => sum + row.value, 0);
  const flow = total ? `$${Math.abs(total).toLocaleString("en-US")}m ${total < 0 ? "out of" : "into"} US stocks` : "US stock transfers balanced";
  return (
    <details className={styles.olderCapital}>
      <summary>Federal retirement plan · {flow} in three months
        {stale ? " · stale" : ""}</summary>
      <p className={styles.finePrint}>
        The C Fund holds large US companies. The S Fund covers the rest of the US stock market.
        These amounts show how much participants moved into or out of each fund.
      </p>
      <table className={styles.euroFlows}>
        <caption>Net transfers in millions of dollars</caption>
        <thead>
          <tr>
            <th scope="col">Month</th><th scope="col">C Fund</th>
            <th scope="col">S Fund</th><th scope="col">Combined</th>
          </tr>
        </thead>
        <tbody>
          {periods.map(row => (
            <tr key={row.date}>
              <th scope="row">{period(row.date)}</th>
              <td>{signed(row.large)}</td><td>{signed(row.other)}</td>
              <td>
                {signed(row.value)}
                <span className={styles.transferBar} aria-hidden="true">
                  <span style={{
                    width: `${50 * Math.abs(row.value) / maximum}%`,
                    left: `${50 + 50 * Math.min(0, row.value) / maximum}%`
                  }} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.finePrint}>{signal.limitation}</p>
      <div className={styles.creditSources}>
        <a href={signal.source.url}>Thrift Savings Plan review for {period(periods[2].date)}</a>
        <a href="https://www.frtib.gov/meeting-minutes/">All board reports</a>
      </div>
    </details>
  );
}
