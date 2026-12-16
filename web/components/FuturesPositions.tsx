import { originalReportUrl } from "@/lib/consensus/cftc-release-clocks";
import type { FuturesAccounts } from "@/lib/consensus/futures-evidence";
import styles from "./ManagerPositions.module.css";

const groups=["Dealers","Asset managers","Leveraged funds","Other reporting traders","Nonreportable"];
const date=(day:string,year=false)=>new Date(day+"T12:00:00Z").toLocaleDateString("en-US",
  {month:"short",day:"numeric",year:year?"numeric":undefined,timeZone:"UTC"});
const signed=(n:number)=>(n>0?"+":n<0?"−":"")+(Math.abs(n)/100).toFixed(2);

export default function FuturesPositions({panel:{previous,current},market}:{panel:FuturesAccounts;market:string}){
  return <section className={styles.positions} aria-label={market+" by trader group"}>
    <table className={styles.table}>
      <caption>Net positions as a share of open interest</caption>
      <thead><tr><th scope="col">Trader group</th>
        <th scope="col">{date(current.date)}</th>
        <th scope="col">Change</th>
      </tr></thead>
      <tbody>{groups.map((label,i)=>
        <tr key={label}>
          <th scope="row">{label}</th>
          <td>{signed(current.netBps[i])}%</td>
          <td>{signed(current.netBps[i]-previous.netBps[i])} pp</td>
        </tr>)}</tbody>
    </table>
    <p>Positive means net long. Change is in percentage points since {date(previous.date,true)}.
      The CFTC does not identify traders in the nonreportable group.</p>
    <details className={styles.links}>
      <summary>Check the CFTC reports</summary>
      <div>{[current,previous].map(r=>
        <a key={r.date} href={originalReportUrl(r.date)} rel="noreferrer" target="_blank">
          Futures only · {date(r.date,true)}
        </a>)}</div>
    </details>
  </section>;
}
