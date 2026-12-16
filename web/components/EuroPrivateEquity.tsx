import type { Signal } from "@/lib/consensus/types";
import { effectiveStatus } from "@/lib/consensus/engine";
import styles from "./MorningBoard.module.css";

const quarter = (s: string) => `Q${Number(s.slice(5, 7)) / 3} ${s.slice(0, 4)}`;
const euro = (x: number) => (x < 0 ? "−" : "") + "€" + Math.abs(x).toLocaleString("en-US") + "m";
const billions = (x: number) => (x < 0 ? "−" : "") + (Math.abs(x) / 1000).toFixed(2);
const portal = "https://data.ecb.europa.eu/data/datasets/IVF/IVF.Q.U2.N.TP.";

// The issuance figures describe fund units. US transactions are a separate asset-side measurement.
export default function EuroPrivateEquity({ signal, now }: { signal: Signal; now: string }) {
  const latest = signal.series.at(-1);
  if (!latest || signal.metrics.length !== 16 || signal.series.length !== 4) return null;
  const stale = effectiveStatus(signal, now) === "stale";
  const quarters = signal.series.slice().reverse().map(({ date, value }, i) => {
    const [net, gross, redeemed] = signal.metrics.slice(i * 4, i * 4 + 4);
    return {
      date, value, gross: gross.value, redeemed: redeemed.value,
      provisional: net.label.endsWith("(provisional)")
    };
  });
  return (
    <details className={styles.olderCapital}>
      <summary>Euro-area private equity · {quarter(latest.date)} · {euro(latest.value)} net issuance
        {quarters[0].provisional ? " (provisional)" : ""}{stale ? " · stale" : ""}</summary>
      <p className={styles.finePrint}>{signal.summary}</p>
      <table className={styles.euroFlows}>
        <caption>Fund units in billions of euros</caption>
        <thead>
          <tr>
            <th scope="col">Period</th><th scope="col">Issued</th>
            <th scope="col">Redeemed</th><th scope="col">Net</th>
          </tr>
        </thead>
        <tbody>
          {quarters.map(q => (
            <tr key={q.date}>
              <th scope="row">{quarter(q.date)}{q.provisional ? "*" : ""}</th>
              <td>{billions(q.gross)}</td><td>{billions(q.redeemed)}</td><td>{billions(q.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.finePrint}>
        {quarters.some(q => q.provisional) && "* Provisional. "}The ECB reports these figures separately. Rounding can affect totals.
        {" "}US listed shares are a separate measure of what the funds bought or sold. Global capital calls and distributions remain unmeasured.
      </p>
      <div className={styles.creditSources}>
        <a href={signal.source.url}>ECB net issuance</a>
        <a href={portal + "A51.A.4.US.0000.Z01.E"}>ECB US shares</a>
      </div>
    </details>
  );
}
