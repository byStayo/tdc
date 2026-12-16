import {itemNames,type FilingEvents} from "@/lib/consensus/filing-events";
import type {DisclosureFund} from "@/lib/consensus/fund-current-reports";
import styles from "./FilingEvents.module.css";

export default function FilingSubjects({panel,fund}:{panel:FilingEvents;fund:DisclosureFund}){
  const group=panel.groups.find(g=>g.fund===fund);
  if(!group)return null;
  const {older,recent}=group;
  const codes=[...new Set([...recent.subjects,...older.subjects].map(row=>row.code))].sort();
  const total=(period:typeof recent,code:string)=>period.subjects.find(s=>s.code===code)?.count ?? 0;
  return <section className={styles.block}>
    <table>
      <caption>{fund} · What companies reported</caption>
      <thead><tr><th scope="col">Form 8-K</th><th scope="col">Prior 5</th><th scope="col">Latest 5</th></tr></thead>
      <tbody>
        <tr><th scope="row">Reports</th><td>{older.total}</td><td>{recent.total}</td></tr>
        <tr><th scope="row">Filed after the event date</th><td>{older.earlierEvent}</td><td>{recent.earlierEvent}</td></tr>
        {codes.map(code=><tr key={code}>
          <th scope="row">{itemNames[code]}</th>
          <td>{total(older,code)}</td><td>{total(recent,code)}</td>
        </tr>)}
      </tbody>
    </table>
    <p>Each column covers five trading sessions. A company can submit several reports, and one report can cover several subjects.</p>
    <a href="https://www.sec.gov/files/form8-k.pdf" target="_blank" rel="noreferrer">SEC filing definitions</a>
  </section>;
}
