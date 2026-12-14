"use client";

import {useSearchParams} from "next/navigation";
import {ArrowUpRight, Check, ChevronLeft, ChevronRight, Minus, Clock3} from "lucide-react";
import {HORIZONS, INSTRUMENTS, type Horizon} from "@/lib/consensus/types";
import type {Roadmap} from "@/scripts/product-roadmap";
import s from "./roadmap.module.css";

type Group=Roadmap["sessions"][number];
type Window=Group | Roadmap["noIssue"][number];
type State=Group["funds"][number]["state"]|"unissued";
const hasIssue=(w:Window):w is Group=>"funds" in w;
const symbols=INSTRUMENTS.filter(n=>n!=="MARKET");
const labels={daily:"Daily",weekly:"Weekly",monthly:"Monthly"};
const meanings:Record<State,string>={
  eligible:"Eligible input",
  earlier_engine:"Earlier rules",
  restricted:"Restricted input",
  missing:"Price pending",
  unissued:"No forecast",
};
const stamp=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const clock=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",hour:"numeric",
  minute:"2-digit",timeZone:"America/New_York",timeZoneName:"short"});
const day=(d:string)=>stamp.format(new Date(d));
const shortDate=(d:string)=>Number(d.slice(5,7))+"/"+Number(d.slice(-2));
const count=(r:Group)=>r.funds.filter(f=>f.state==="eligible").length;
const allFive=(r:Window)=>hasIssue(r) && r.funds.every(f=>f.selected===r.finalEdition && f.state==="eligible");
const archive=(id:string)=>"/consensus/"+id+".json";

function Mark({state}:{state:State}){
  const icon=state==="eligible"?<Check size={15} strokeWidth={2.7}/> :
    state==="missing"?<Clock3 size={13} strokeWidth={2.1}/> :
    state==="unissued"?<Minus size={12}/>:<i/>;
  return <span className={s.cellMark} data-state={state} aria-hidden="true">{icon}</span>;
}

// Keep the selected date on screen at every width without scrolling the page.
// Narrow and medium spans nest inside the wider span.
function span(size:number,at:number,width:number){
  const end=Math.min(size,Math.max(width,at+1+Math.floor((width-1)/2)));
  return [Math.max(0,end-width),end] as const;
}
export default function OutcomeHistory({sessions,noIssue}:Pick<Roadmap,"sessions"|"noIssue">){
  const params=useSearchParams();
  const period=HORIZONS.find(h=>h===params.get("period"))??"daily";
  const rows:Window[]=[...sessions,...noIssue].filter(v=>v.horizon===period)
    .sort((a,b)=>a.entry.localeCompare(b.entry));
  const latest=rows.findLastIndex(hasIssue);
  const at=rows.findIndex(r=>r.entry===params.get("session"));
  const selected=at>=0?at:Math.max(0,latest);
  const chosen=rows[selected];
  const [start,end]=span(rows.length,selected,15);
  const [midStart,midEnd]=span(rows.length,selected,9);
  const [smallStart,smallEnd]=span(rows.length,selected,5);
  const lastComplete=rows.findLast(allFive);
  const missing=rows.filter(d=>!hasIssue(d)).length;
  function choose(h:Horizon,entry?:string){
    const url=new URL(window.location.href);
    url.searchParams.set("period",h);
    if(entry)url.searchParams.set("session",entry);else url.searchParams.delete("session");
    url.hash="outcomes";
    window.history.replaceState(null,"",url);
  }
  return <section className={s.history} id="outcomes" aria-labelledby="outcomes-title">
    <div className={s.heading}>
      <h3 id="outcomes-title">Outcomes by session</h3>
      <div role="group" aria-label="Outcome period" className={s.switcher}>
        {HORIZONS.map(h=><button key={h} type="button" aria-pressed={period===h}
          onClick={()=>choose(h)}>{labels[h]}</button>)}
      </div>
    </div>
    {!chosen?<p>No {period} window has reached its close.</p>:<>
      <p>Each column starts at the US open. {rows.length-missing} of {rows.length} completed windows had a forecast.
        {" "}{missing>0 && <>An opening without one adds no outcome to the model.</>}</p>
      <div className={s.sessionControls}>
        <div>
          <button type="button" aria-label="Previous opening" disabled={selected===0}
            onClick={()=>choose(period,rows[selected-1].entry)}><ChevronLeft size={18}/></button>
          <select aria-label="Session opening date" value={chosen.entry} onChange={e=>choose(period,e.target.value)}>
            {rows.slice().reverse().map(d=><option value={d.entry} key={d.entry}>{day(d.entry)} · {hasIssue(d)?count(d)+"/5":"No issue"}</option>)}
          </select>
          <button type="button" aria-label="Next opening" disabled={selected===rows.length-1}
            onClick={()=>choose(period,rows[selected+1].entry)}><ChevronRight size={18}/></button>
        </div>
        {lastComplete && <button type="button" className={s.jumpComplete}
          onClick={()=>choose(period,lastComplete.entry)}>Last with all five eligible · {day(lastComplete.entry)}</button>}
      </div>
      <div className={s.windowMatrix} role="group" aria-label="ETF history by opening date">
        <div className={s.tickers} aria-hidden="true"><small>ETF</small>{symbols.map(t=><span key={t}>{t}</span>)}</div>
        {rows.slice(start,end).map((row,i)=>{
          const idx=i+start;
          const size=idx<midStart||idx>=midEnd?"wide":idx<smallStart||idx>=smallEnd?"medium":"any";
          const states: State[]=hasIssue(row)?row.funds.map(r=>r.state):symbols.map(()=>"unissued");
          const a11y=day(row.entry)+", "+(hasIssue(row)?row.funds.map(f=>f.instrument+" "+meanings[f.state]).join(", "):"No forecast");
          return <button key={row.entry} type="button" aria-pressed={idx===selected} data-size={size}
            title={a11y} aria-label={shortDate(row.entry) + ". " + a11y} onClick={()=>choose(period,row.entry)}>
            <small>{shortDate(row.entry)}</small>
            {states.map((state,k)=><Mark state={state} key={symbols[k]}/>)}
          </button>;
        })}
      </div>
      <div className={s.historyLegend}>
        <span><Mark state="eligible"/>Eligible</span>
        <span><Mark state="restricted"/>Excluded</span>
        <span><Mark state="missing"/>Price pending</span>
        <span><Mark state="unissued"/>No forecast</span>
      </div>
      <div className={s.selection} role="status" aria-atomic="true">
        <div className={s.heading}>
          <strong>{day(chosen.entry)}{chosen.exit!==chosen.entry && <> → {day(chosen.exit)}</>}</strong>
          <b>{hasIssue(chosen)?count(chosen)+" of 5 eligible":"No forecast issued"}</b>
        </div>
        {hasIssue(chosen)?<>
          <dl>{chosen.funds.map(f=><div key={f.instrument}>
            <dt>{f.instrument}</dt>
            <dd><Mark state={f.state}/>{meanings[f.state]}
              {f.selected && f.selected!==chosen.finalEdition && <a href={archive(f.selected)}>Earlier issue</a>}
            </dd>
          </div>)}</dl>
          <p>{chosen.editions>1 && <>{chosen.editions} editions shared this opening. </>}
            <a href={archive(chosen.finalEdition)}>Final issue · {clock.format(new Date(chosen.issuedAt))} <ArrowUpRight size={13}/></a></p>
          {chosen.funds.some(f=>f.selected && f.selected!==chosen.finalEdition) &&
            <p>An earlier issue counts where the final edition still lacks a verified outcome.</p>}
        </>:<p>There was no edition for this opening. Adding a price later cannot create a forecast.</p>}
      </div>
      <p>Eligibility requires a verified result, the current rules and permission to use the inputs for training.
        {" "}<a href="/consensus/outcomes.json">View settlement records <ArrowUpRight size={13}/></a></p>
    </>}
  </section>;
}
