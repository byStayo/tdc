import { useState } from "react";
import type { Signal } from "@/lib/consensus/types";
import type { GroupPair } from "@/lib/consensus/cftc-account-pairs";
import { originalReportUrl } from "@/lib/consensus/cftc-release-clocks";
import styles from "./OptionGroups.module.css";

const names = ["Dealers", "Asset managers", "Leveraged funds", "Other reporting traders", "Nonreportable"];
const integer = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero" });
const fixed = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (s: string, year = false) => new Date(s + "T12:00:00Z").toLocaleDateString("en-US",
  { month: "short", day: "numeric", year: year ? "numeric" : undefined, timeZone: "UTC" });
type Market = { id: string; label: string; panel: GroupPair; vx: boolean; signal: Signal };

export default function OptionGroups({ rows }: { rows: Signal[] }) {
  const [selected, setSelected] = useState("");
  const markets: Market[] = [];
  for (const signal of rows) {
    const groups = signal.optionAccountPairs;
    if (!groups || signal.series.length !== 2 || signal.optionInterestReports?.length !== 2) continue;
    markets.push({ id: signal.id, label: signal.shortLabel, panel: groups.options, vx: false, signal });
    if (groups.volatilityNetBps) {
      markets.push({ id: "vix", label: "VIX futures", panel: groups.volatilityNetBps, vx: true, signal });
    }
  }
  if (!markets.length) return null;
  const { id, label, panel, vx, signal } = markets.find(m => m.id === selected) ?? markets[0];
  const [previous, current] = signal.series.map(p => p.date);
  const max = Math.max(1, ...panel.current.map(Math.abs));
  const format = (v: number, diff = false) => vx ? fixed.format(v / 100) + (diff ? " pp" : "%") : integer.format(v);
  return (
    <details className={styles.groups}>
      <summary>Compare trader groups</summary>
      <div className={styles.controls}>
        {markets.length > 1 ? (
          <label>Market
            <select value={id} onChange={e => setSelected(e.currentTarget.value)}>
              {markets.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
        ) : <strong>{label}</strong>}
      </div>
      <div aria-live="polite" aria-atomic="true">
        <table className={styles.table}>
          <caption>{label} · {vx ? "Net futures positions as a share of open interest" : "Net options contribution in futures equivalents"}</caption>
          <thead><tr>
            <th scope="col">Trader group</th>
            <th scope="col" className={styles.chart}>Short / Long</th>
            <th scope="col" className={styles.earlier}>{day(previous)}</th>
            <th scope="col">{day(current)}</th>
            <th scope="col">Change</th>
          </tr></thead>
          <tbody>{names.map((name, i) => {
            const value = panel.current[i];
            return <tr key={name}>
              <th scope="row">{name}</th>
              <td className={styles.chart} aria-hidden="true">
                <span><i data-side={value < 0 ? "short" : "long"} style={{ width: Math.abs(value) / max * 50 + "%" }} /></span>
              </td>
              <td className={styles.earlier}>{format(panel.previous[i])}</td>
              <td>{format(value)}</td>
              <td>{format(value - panel.previous[i], true)}</td>
            </tr>;
          })}</tbody>
        </table>
        <p>Change since {day(previous, true)}{vx ? " in percentage points" : ""}.
          {vx ? " The VIX contract tracks expected S&P 500 volatility. Positive values mean net long volatility."
            : " We subtract each group’s net futures position from its net position including options. Positive values mean options added long exposure. Whole numbers can leave a small difference across groups."}</p>
        <p>The CFTC does not identify nonreportable traders. These figures carry no vote.</p>
      </div>
      <div className={styles.links}>
        {[current, previous].map(s => <a href={originalReportUrl(s)} key={s} target="_blank" rel="noreferrer">
          Futures only · {day(s, true)}
        </a>)}
      </div>
    </details>
  );
}
