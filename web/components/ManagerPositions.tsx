import { fundCover, fundManagers, trackedFunds, type ManagerFunds, type TrackedFund } from "@/lib/consensus/manager-identity";
import type { Instrument } from "@/lib/consensus/types";
import styles from "./ManagerPositions.module.css";

const fields = ["shares","calls","puts"] as const;
const quarter = (day: string) => "Q" + Number(day.slice(5,7)) / 3 + " " + day.slice(0,4);
const compact = new Intl.NumberFormat("en-US", { notation:"compact", maximumFractionDigits:1 });
const date = (day: string) => new Date(day).toLocaleDateString("en-US", { month:"short", day:"numeric", year:"numeric", timeZone:"UTC" });

function Amounts({ panel, fund }: {panel: ManagerFunds; fund: TrackedFund}) {
  return <table className={styles.table}>
    <caption>{fund} · shares reported at quarter end</caption>
    <thead><tr><th scope="col">Manager</th><th scope="col">Shares</th><th scope="col">Calls</th><th scope="col">Puts</th></tr></thead>
    <tbody>{panel.map(({cik, current, previous}, i) =>
      <tr key={cik}>
        <th scope="row">{fundManagers[i].label}</th>
        {fields.map(field => {
          const before = previous.positions[fund][field], after = current.positions[fund][field];
          const actual = (n:number) => n.toLocaleString("en-US");
          const label = actual(after) + " vs " + actual(before);
          return <td key={field} title={label}>
            <span aria-hidden="true">{compact.format(after)}<small>{compact.format(before)}</small></span>
            <span className={styles.sr}>{label}</span>
          </td>;
        })}
      </tr>)}</tbody>
  </table>;
}

export default function ManagerPositions({ panel, instrument }: {panel: ManagerFunds; instrument: Instrument}) {
  const current = quarter(panel[0].current.period), previous = quarter(panel[0].previous.period);
  return <section className={styles.positions} aria-label="Reported fund positions">
    {instrument === "MARKET" ? <table className={styles.table}>
      <caption>Managers reporting an increase · {current} vs {previous}</caption>
      <thead><tr><th scope="col">ETF</th><th scope="col">Shares</th><th scope="col">Calls</th><th scope="col">Puts</th></tr></thead>
      <tbody>{trackedFunds.map(fund=><tr key={fund}>
        <th scope="row">{fund}</th>
        {fields.map(field=><td key={field}>{panel.filter(r=>r.current.positions[fund][field] > r.previous.positions[fund][field]).length} of {panel.length}</td>)}
      </tr>)}</tbody>
    </table> : <>
      <p>Each cell shows {current} above {previous}.</p>
      <Amounts panel={panel} fund={instrument}/>
    </>}
    <p>Calls and puts count underlying ETF shares. The filings leave out short positions and can include hedges.</p>
    <details className={styles.links}>
      <summary>Check the SEC filings</summary>
      {panel.map((row,i)=><div key={row.cik}>
        <b>{fundManagers[i].label}</b>
        {[row.current,row.previous].map(q=>q.filings.map(f=>
          <a key={f.accession} href={fundCover(row.cik,f.accession)} rel="noreferrer" target="_blank">
            {quarter(q.period)} · {f.amendment ? "Restated" : "Filed"} {date(f.filed)}
          </a>))}
      </div>)}
    </details>
  </section>;
}
