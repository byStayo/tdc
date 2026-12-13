"use client";

import {useState} from "react";
import {ChevronDown} from "lucide-react";
import {recordKey,summarizeSelection} from "@/lib/consensus/price-selection";
import type {Roadmap} from "@/scripts/product-roadmap";
import s from "./roadmap.module.css";

const date=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const forecasts=(n:number)=>`${n} forecast${n===1?"":"s"}`;
const records=(n:number)=>`${n} record${n===1?"":"s"}`;

export default function PriceGaps({report,groups}:{report:Roadmap["priceGaps"];groups:Roadmap["priceNeeds"]}) {
  const [selected,setSelected]=useState<Set<string>>(()=>new Set());
  if(!report || (!report.records && !report.awaitingReview))return null;
  const missing=report.rows.filter(row=>row.missing.length);
  const keys=missing.flatMap(row=>row.missing.map(m=>recordKey(row.instrument,m.session)));
  const peak=Math.max(1,...missing.flatMap(row=>row.missing.map(m=>m.affected)));
  const check=groups && summarizeSelection(groups,selected);
  function toggle(key:string) {
    setSelected(prev=>{
      const next=new Set(prev);
      if(next.has(key))next.delete(key);
      else next.add(key);
      return next;
    });
  }
  return <div className={s.gaps} id="price-evidence">
    <h3>{report.records ? `${report.records} missing ETF ${report.records===1?"record":"records"}` : "Price review pending"}</h3>
    {check ? <>
      <p>Each record covers one ETF on one trading day. Select dates to see how many forecasts would have all their missing prices. Each forecast counts once. All price windows still need verification.</p>
      <div className={s.gapImpact}>
        <div role="status" aria-atomic="true" data-price-impact="">
          {selected.size ? <>
            <strong>{check.covered} of {check.total}</strong> would have every price record
            <small>{records(selected.size)} selected · {check.horizons.daily} daily · {check.horizons.weekly} weekly · {check.horizons.monthly} monthly</small>
            {check.partial>0 && <small>{forecasts(check.partial)} would still need other dates.</small>}
          </> : <>
            <strong>{forecasts(check.one)}</strong> {check.one===1?"needs":"need"} one record
            <small>{forecasts(check.total-check.one)} {check.total-check.one===1?"needs":"need"} several records.</small>
          </>}
        </div>
        <div className={s.gapActions}>
          <button type="button" onClick={()=>setSelected(new Set(keys))} disabled={selected.size===keys.length}>Select all</button>
          <button type="button" onClick={()=>setSelected(new Set())} disabled={!selected.size}>Clear</button>
        </div>
      </div>
      <div className={s.gapLegend}><span>Only this date missing</span><span>Other dates missing too</span></div>
    </> : report.records>0 && <p>Each record covers one ETF on one trading day. Some forecasts need several dates, so the counts overlap.</p>}
    {missing.map(row=>{
      const days=row.missing;
      const chosen=days.filter(day=>selected.has(recordKey(row.instrument,day.session))).length;
      return <details key={row.instrument} className={s.gapFund}>
        <summary><b>{row.instrument}</b><span>{chosen ? `${chosen} of ${days.length} selected` :
          days.length===1 ? date.format(new Date(days[0].session)) : days.length+" dates"}</span>
          <span>{forecasts(row.due-row.windowReview)}</span><ChevronDown size={16} aria-hidden="true"/></summary>
        {check && <div className={s.gapColumns} aria-hidden="true"><span>Trading day</span><span>Only</span><span>Total</span></div>}
        <ul aria-label={row.instrument+" forecasts affected by date"}>
          {days.map(day=>{
            const id=recordKey(row.instrument,day.session), label=date.format(new Date(day.session));
            const only=check?.singles.get(id)??0;
            const marks=<>
              <time dateTime={day.session}>{label}</time>
              <span className={s.gapTrack} aria-hidden="true">
                <i style={{width:((check?only:day.affected)/peak*100)+"%"}}/>
                {check && <i style={{width:((day.affected-only)/peak*100)+"%"}}/>}
              </span>
              {check && <span className={s.gapOnly}>{only}</span>}
              <b>{day.affected}</b>
            </>;
            return <li key={id}>{check ? <label className={s.gapRow}>
              <input type="checkbox" checked={selected.has(id)} onChange={()=>toggle(id)}
                aria-label={`${row.instrument} ${label}, only missing date for ${forecasts(only)}, ${forecasts(day.affected)} affected`}/>
              {marks}
            </label> : <div className={s.gapLegacy}>{marks}</div>}</li>;
          })}
        </ul>
      </details>;
    })}
    {report.awaitingReview>0 && <p>{report.awaitingReview} more {report.awaitingReview===1?"forecast needs":"forecasts need"} a complete, independently checked price window from one approved source.</p>}
  </div>;
}
