import {
  optionETFs, optionFilers, optionPair, renderedOptions, sideLabel, type OptionDisclosures,
} from "@/lib/consensus/fund-option-identity";
import type { Instrument } from "@/lib/consensus/types";
import styles from "./ManagerPositions.module.css";

const quarter = (day:string) => "Q"+Number(day.slice(5,7))/3+" "+day.slice(0,4);
const joinETFs = new Intl.ListFormat("en-US",{type:"conjunction"});
const percent = (bps:number) => (bps/100).toFixed(2)+"%";
const date = (day:string) => new Date(day).toLocaleDateString("en-US",{
  year:"numeric", month:"short", day:"numeric", timeZone:"UTC",
});

export default function ReportedOptions({reports,instrument}:{
  reports:OptionDisclosures; instrument:Instrument;
}) {
  const tickers = optionETFs.filter(t=>instrument==="MARKET" || instrument===t);
  return <section className={styles.positions} aria-label="Reported ETF options">
    <table className={styles.table}>
      <caption>Exercise amount as a share of the reporting fund’s net assets</caption>
      <thead><tr>
        <th scope="col">ETF</th>
        <th scope="col">{quarter(reports[1].period)}</th>
        <th scope="col">{quarter(reports[0].period)}</th>
      </tr></thead>
      <tbody>{tickers.map(ticker=>{
        const [now, then] = optionPair(reports,ticker);
        return <tr key={ticker}>
          <th scope="row">{ticker}<small>{sideLabel(ticker)}</small></th>
          <td>{percent(then.basisPoints)}</td>
          <td>{percent(now.basisPoints)}</td>
        </tr>;
      })}</tbody>
    </table>
    {reports.filter((report,i)=>i%2===0 && tickers.some(t=>report.positions[t])).map(report=>
      <p key={report.fund}>
        {optionFilers[report.fund].portfolio} {report.fund==="EPI" ? "wrote calls" : "bought puts"} on{" "}
        {joinETFs.format(tickers.filter(t=>report.positions[t]))}.
        {" "}The last of these contracts expired {date(tickers.flatMap(t=>{
          const leg = report.positions[t];
          return leg ? [leg.finalExpiry] : [];
        }).sort().at(-1)!)}.
      </p>
    )}
    <details className={styles.links}>
      <summary>Check the SEC option filings</summary>
      {[0,2].map(i=><div key={reports[i].fund}>
        <b>{optionFilers[reports[i].fund].portfolio}</b>
        {reports.slice(i,i+2).map(r=>
          <a key={r.accession} href={renderedOptions(r)} rel="noreferrer" target="_blank">
            {quarter(r.period)} · Filed {date(r.filed)}
          </a>)}
      </div>)}
    </details>
  </section>;
}
