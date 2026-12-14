"use client";

import { useState } from "react";
import ReaderChoice from "@/components/ReaderChoice";
import { ReaderSelect } from "@/components/ReaderInput";
import type { Roadmap } from "@/scripts/product-roadmap";
import s from "./roadmap.module.css";

type Model=Roadmap["models"][number];
const key=(m:Model)=>m.instrument+"-"+m.horizon;
const format=new Intl.NumberFormat("en-US");

/** Only public counts cross into this client component. Both selections were
 * calculated before looking at any return, call or forecast probability. */
export default function ModelEvidence({models}:{models:Model[]}) {
  const [pick,setPick]=useState("all");
  const [scenario,setScenario]=useState(false);
  const groups=pick==="all"?models:models.filter(m=>key(m)===pick);
  const sum=(value:(m:Model)=>number)=>groups.reduce((n,m)=>n+value(m),0);
  const elapsed=sum(m=>m.elapsed), verified=sum(m=>m.confirmed);
  const distinct=sum(m=>scenario?m.distinctIfComplete:m.distinct);
  const current=sum(m=>scenario?m.currentIfComplete:m.current);
  const allowed=sum(m=>m.permitted), full=sum(m=>m.fullPriceCount);
  const samples=sum(m=>m.samples), eligible=scenario?full:allowed;
  const priceCount=scenario?elapsed:verified;
  const steps=[
    ["Elapsed forecasts",elapsed,"Reached the scheduled close"],
    [scenario?"Assumed approvals":"Verified outcomes",priceCount,scenario?"All elapsed prices assumed valid":format.format(elapsed-verified)+" awaiting price checks"],
    ["Distinct outcomes",distinct,format.format(priceCount-distinct)+" earlier editions excluded"],
    ["Current rules",current,format.format(distinct-current)+" used earlier rules"],
    ["Eligible inputs",eligible,format.format(current-eligible)+" use restricted inputs"],
  ] as const;
  const only=groups.length===1?groups[0]:null;
  return <div className={s.evidence} id="model-evidence">
    <div className={s.heading}>
      <h3>Which outcomes count?</h3>
      <ReaderSelect aria-label="Model breakdown" value={pick} onValue={setPick}>
        <option value="all">All {models.length} models</option>
        {models.map(m=><option key={key(m)} value={key(m)}>{m.instrument} · {m.horizon}</option>)}
      </ReaderSelect>
    </div>
    <div className={s.evidenceBody}>
      <div className={s.byStep}>
        <div role="group" aria-label="Price evidence scenario" className={s.switcher}>
          <ReaderChoice aria-pressed={!scenario} onClick={()=>setScenario(false)}>Recorded</ReaderChoice>
          <ReaderChoice aria-pressed={scenario} onClick={()=>setScenario(true)}>If all prices clear</ReaderChoice>
        </div>
        <ol aria-label="Outcome selection">
          {steps.map(([label,n,why])=><li key={label}>
            <span>{label}</span><b>{format.format(n)}</b>
            <span aria-hidden="true" className={s.track}><i style={{width:(elapsed?n/elapsed*100:0)+"%"}}/></span>
            <small>{why}</small>
          </li>)}
        </ol>
      </div>
      <div className={s.evidenceResult} role="status" aria-atomic="true">
        <span className={s.kicker}>{scenario?"Scenario only":"Recorded"} · {only?only.instrument+" "+only.horizon:"All models"}</span>
        <strong>{format.format(eligible)}</strong>
        <h4>{eligible===1?"input-eligible outcome":"input-eligible outcomes"}</h4>
        <p>{scenario?<>The recorded count is {format.format(allowed)}. This assumes we can verify every elapsed price window.
          No new results enter the ledger.</>:<>Each ETF and horizon keeps the last verified edition before its opening bell.
          An older rule set or restrictions on using a source for training can exclude that result.</>}</p>
        <p>{only?<>This model has {samples} of {only.minimum} required samples.</>:
          <>The {format.format(samples)} recorded samples are split across {models.length} models.
            Each ETF and horizon must qualify separately.</>}</p>
      </div>
    </div>
  </div>;
}
