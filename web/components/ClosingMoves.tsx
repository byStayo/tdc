"use client";
import { useMemo } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import type { Snapshot, Instrument } from "@/lib/consensus/types";
import { closingMoves, moveCaption, signedReturn, periods } from "@/lib/market-moves";
import { INSTRUMENT_REPORTS } from "@/lib/instrument-reports";
import { deskUrl } from "@/lib/desk";
import { dateLabel } from "@/lib/date-format";
import s from "./ClosingMoves.module.css";

export default function ClosingMoves({snapshot, instrument, select, period, setPeriod, historical}:{
  snapshot:Snapshot; instrument:Instrument; select:(symbol:Instrument)=>void;
  period:0|1|2; setPeriod:(p:0|1|2)=>void; historical:boolean;
}) {
  const rows=useMemo(()=>closingMoves(snapshot),[snapshot]);
  const story=moveCaption(rows,instrument,period);
  const scale=Math.max(.1,...rows.map(row=>Math.abs(row.values[period])));
  const isMarket=instrument==="MARKET";
  return <section aria-label="Closing moves" className={s.close}>
    <div className={s.lead}>
      <div className={s.when}>{rows.length ? <>Market close <span>·</span> <time dateTime={rows[0].session}>{dateLabel(rows[0].session)}</time></> : "Market overview"}</div>
      <div aria-live="polite" aria-atomic="true">
        <h2>{story?.title ?? (isMarket?"Market outlook":instrument+" outlook")}</h2>
        <p>{story?.description ?? "This edition has no verified closing comparison for this selection. You can still explore its published signals."}</p>
      </div>
      <div className={s.links}>
        {!historical&&<a href={isMarket?"/research-desk":deskUrl("reports",instrument)}>
          {isMarket?"Read the market brief":"Read the "+instrument+" report"}<ArrowRight size={17} aria-hidden="true"/>
        </a>}
        {!isMarket&&<button onClick={()=>select("MARKET")}>All funds</button>}
      </div>
    </div>
    <div className={s.comparison}>
      <div className={s.top}>
        <h3>{rows.length ? "Compare ETFs" : "Explore ETFs"}</h3>
        {!!rows.length && <div role="group" aria-label="Trading days">
          {periods.map((days,i)=><button key={days} aria-pressed={i===period}
            aria-label={days+" trading "+(days===1?"day":"days")} onClick={()=>setPeriod(i as 0|1|2)}>{days}D</button>)}
        </div>}
      </div>
      <div role="group" aria-label="Instrument">
        {INSTRUMENT_REPORTS.map(fund=>{
          const row = rows.find(r=>r.symbol===fund.symbol);
          if (!row) return <button key={fund.symbol} className={s.row} aria-label={fund.symbol}
              aria-description={fund.name+" · No verified return"} aria-pressed={fund.symbol===instrument}
              onClick={()=>select(fund.symbol===instrument?"MARKET":fund.symbol)}>
            <span className={s.fund}><strong>{fund.symbol}</strong><span>{fund.name}</span></span>
            <span/><span className={s.absent}>No data</span><ChevronRight aria-hidden="true" size={15}/>
          </button>;
          return <button key={row.symbol} className={s.row} data-down={row.values[period]<0}
            aria-label={row.symbol} aria-description={row.name+" "+signedReturn(row.values[period])+" over "+periods[period]+(period===0?" trading day":" trading days")} aria-pressed={row.symbol===instrument} onClick={()=>select(row.symbol===instrument?"MARKET":row.symbol)}>
          <span className={s.fund}><strong>{row.symbol}</strong><span>{row.name}</span></span>
          <span aria-hidden="true" className={s.track}><i style={{width:Math.abs(row.values[period])/scale*49+"%"}}/></span>
          <strong className={s.value}>{signedReturn(row.values[period])}</strong><ChevronRight aria-hidden="true" size={15}/>
        </button>;})}
      </div>
      {!!rows.length && <details><summary>How returns are measured</summary>
        <p>Each bar starts at zero. Left is a loss and right is a gain. Returns compare closing prices over {periods[period]} trading {period===0?"day":"days"}, including cash distributions. The scale follows the largest move. Source <a href={rows[0].source}>Market History</a>.</p>
      </details>}
    </div>
  </section>;
}
