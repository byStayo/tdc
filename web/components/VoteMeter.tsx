import type { Consensus } from "@/lib/consensus/types";
import { voteSummary } from "@/lib/vote-summary";
import s from "./VoteMeter.module.css";

export default function VoteMeter({ view }: {view: Consensus}) {
  const {total,voted,context,missing,threshold} = voteSummary(view);
  const parts = [
    {label:"voted", count:voted, tone:s.counted},
    {label:"for context", count:context, tone:s.observed},
    {label:"unavailable", count:missing, tone:s.missing},
  ];
  return <div className={s.meter}>
    <p><strong>{voted} of {total}</strong> signal groups voted.{threshold !== null
      ? <> At least <strong>{threshold}</strong> must vote for a forecast.</>
      : view.abstain ? " The evidence fell short of the forecast rules." : " Each colored segment represents one group."}</p>
    <div className={s.scale} aria-hidden="true">
      {parts.map(({label,count,tone})=>Array.from({length:count},(_,i)=><i key={label+i} className={tone}/>))}
    </div>
    <div className={s.labels}>
      {parts.map(({label,count,tone})=><span key={label}><i className={tone} aria-hidden="true"/>{count} {label}</span>)}
    </div>
  </div>;
}
