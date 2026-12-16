"use client";

import {useRef,useState} from "react";
import type {Signal} from "@/lib/consensus/types";
import s from "./OptionMovePanel.module.css";

const bands=["Inside the narrower range","Inside the wider range only","Outside both ranges"];
const dateLabel=(d:string,year=false)=>new Intl.DateTimeFormat("en-US",{
  timeZone:"UTC",month:"short",day:"numeric",...(year?{year:"numeric"}:{}),
}).format(new Date(d+"T12:00:00Z"));
const fund=(s:Signal)=>s.instruments[0];

export default function OptionMovePanel({rows,older=false}:{rows:Signal[];older?:boolean}){
  const [picked,setPicked]=useState(19);
  const buttons=useRef<Array<HTMLButtonElement|null>>([]);
  if(!rows.length || !rows.every(r=>r.series.length===20 && r.metrics.length===4))return null;
  const dates=rows[0].series.map(r=>r.date);
  const total=rows.length*20;
  const outside=rows.reduce((n,r)=>n+r.metrics[3].value,0);
  const label=(i:number)=>dateLabel(dates[i],true)+". "+rows.map(r=>fund(r)+" "+bands[r.series[i].value].toLowerCase()).join(". ");
  const select=(i:number,focus=false)=>{
    const next=Math.max(0,Math.min(19,i));
    setPicked(next);
    if(focus)buttons.current[next]?.focus({preventScroll:true});
  };
  const day=dates[picked];
  const breaches=rows.filter(r=>r.series[picked].value===2).map(fund);
  return <section className={s.comparison} aria-label="Moves versus option ranges">
    <div className={s.inner}>
      <header className={s.heading}>
        <div>
          <h3>Moves versus option ranges</h3>
          <p>{dateLabel(dates[0])} – {dateLabel(dates[19],true)}{older?" · Older observations":""}</p>
        </div>
        <p className={s.total}><strong>{total-outside} <span>of {total}</span></strong> inside the wider range</p>
      </header>
      <div className={s.legend}>
        {["Inside both","Wider range only","Outside both"].map((b,i)=>
          <span key={b}><i data-level={i}/>{b}</span>)}
      </div>
      <div className={s.grid}>
        <div className={s.axis}><span>Fund</span><span>Last 20 sessions</span><span>Outside</span><span>IV rank</span></div>
        <div className={s.labels}>{rows.map(r=><strong key={r.id}>{fund(r)}<small aria-label={"Implied volatility rank "+r.metrics[0].value+" out of five"}>IV {r.metrics[0].value}</small></strong>)}</div>
        <div className={s.days} role="group" aria-label="Session results. Use the left and right arrows to change date.">
          {dates.map((d,i)=><button type="button" key={d} ref={el=>{buttons.current[i]=el}}
            tabIndex={i===picked?0:-1} aria-label={label(i)} aria-pressed={i===picked}
            onClick={()=>select(i)}
            onKeyDown={e=>{
              const key=e.key;
              if(key!=="ArrowLeft"&&key!=="ArrowRight"&&key!=="Home"&&key!=="End")return;
              e.preventDefault();
              select(key==="Home"?0:key==="End"?19:key==="ArrowLeft"?i-1:i+1,true);
            }}>
            {rows.map(r=><span key={r.id}><i data-level={r.series[i].value}/></span>)}
          </button>)}
        </div>
        <div className={s.count}>{rows.map(r=>
          <span key={r.id} aria-label={fund(r)+" outside both ranges on "+r.metrics[3].value+" of 20 days"}>{r.metrics[3].value}<small>/20</small></span>)}</div>
        <div className={s.rank}>{rows.map(r=>
          <span key={r.id} aria-label={fund(r)+" implied volatility rank "+r.metrics[0].value+" out of 5"}>{r.metrics[0].value}<small>/5</small></span>)}</div>
      </div>
      <div className={s.inspect}>
        <div className={s.controls}>
          <button type="button" aria-label="Previous session" disabled={picked===0} onClick={()=>select(picked-1)}>←</button>
          <time dateTime={day}>{dateLabel(day)}</time>
          <button type="button" aria-label="Next session" disabled={picked===19} onClick={()=>select(picked+1)}>→</button>
        </div>
        <span aria-hidden="true">{breaches.length ? breaches.join(", ")+" outside both ranges" : (rows.length===1?fund(rows[0])+" inside":"All funds inside")+" the wider range"}</span>
        <span className={s.spoken} aria-live="polite">{label(picked)}</span>
      </div>
      <p className={s.caption}>Reconstructed from closing prices and the previous session’s options.</p>
      <details>
        <summary>How these ranges work</summary>
        <p>Each cell compares a dividend-adjusted closing move with the prior session’s options. The inner range spans one standard deviation. The wider range is the provider’s 90% estimate. The counts use reconstructed history and can change with revisions.</p>
        <p>IV rank compares each fund’s latest implied volatility with its previous 60 sessions. A rank of 5 is the highest fifth. These figures describe the size of moves and carry no directional vote.</p>
        <p>Sources include <a href={rows[0].source.url}>SentiSense options</a>, <a href="https://getmarkethistory.com/docs/guides/historical-stock-market-data/">Market History</a> and issuer distributions.</p>
      </details>
    </div>
  </section>;
}
