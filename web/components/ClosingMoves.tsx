"use client";
import { ArrowRight, ChevronRight } from "lucide-react";
import Link from "./PublicationLink";
import ReaderChoice from "./ReaderChoice";
import type { Instrument } from "@/lib/consensus/types";
import { type closingMoves, moveCaption, signedReturn, periods } from "@/lib/market-moves";
import { INSTRUMENT_REPORTS } from "@/lib/instrument-reports";
import { deskUrl } from "@/lib/desk";
import { dateLabel } from "@/lib/date-format";
import s from "./ClosingMoves.module.css";

export default function ClosingMoves({rows, instrument, select, period, setPeriod, historical}:{
  rows:ReturnType<typeof closingMoves>; instrument:Instrument; select:(symbol:Instrument)=>void;
  period:0|1|2; setPeriod:(p:0|1|2)=>void; historical:boolean;
}) {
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
        {!historical&&<Link href={isMarket?"/research-desk":deskUrl("reports",instrument)}>
          {isMarket?"Read the market brief":"Read the "+instrument+" report"}<ArrowRight size={17} aria-hidden="true"/>
        </Link>}
        {!isMarket&&<ReaderChoice onClick={()=>select("MARKET")}>All funds</ReaderChoice>}
      </div>
    </div>
    <div className={s.comparison}>
      <div className={s.top}>
        <h3>{rows.length ? "Compare ETFs" : "Explore ETFs"}</h3>
        {!!rows.length && <div role="group" aria-label="Trading days">
          {periods.map((days,i)=><ReaderChoice key={days} aria-pressed={i===period}
            aria-label={days+"D · "+days+" trading "+(days===1?"day":"days")} onClick={()=>setPeriod(i as 0|1|2)}>{days}D</ReaderChoice>)}
        </div>}
      </div>
      <div role="group" aria-label="Instrument">
        {INSTRUMENT_REPORTS.map(fund=>{
          const row = rows.find(r=>r.symbol===fund.symbol);
          const change = row?.values[period];
          const selected = fund.symbol===instrument;
          const nameId = "fund-name-"+fund.symbol, returnId = "fund-return-"+fund.symbol;
          return <div key={fund.symbol} className={s.row} data-down={change!==undefined && change<0} data-selected={selected}>
            <span className={s.fund}>
              <ReaderChoice aria-pressed={selected} aria-describedby={nameId+" "+returnId}
                onClick={()=>select(selected?"MARKET":fund.symbol)}>{fund.symbol}</ReaderChoice>
              <span id={nameId}>{fund.name}</span>
            </span>
            <span aria-hidden="true" className={s.track}>
              {change!==undefined&&<i style={{width:Math.abs(change)/scale*49+"%"}}/>}
            </span>
            <strong id={returnId} className={change===undefined?s.absent:s.value}>
              {change===undefined?"No data":<>{signedReturn(change)}
                <span className="sr-only"> over {periods[period]} trading {period===0?"day":"days"}</span></>}
            </strong>
            <ChevronRight aria-hidden="true" size={15}/>
          </div>;
        })}
      </div>
      {!!rows.length && <details suppressHydrationWarning><summary>How returns are measured</summary>
        <p>Each bar starts at zero. Left is a loss and right is a gain. Returns compare closing prices over {periods[period]} trading {period===0?"day":"days"}, including cash distributions. The scale follows the largest move. Source <a href={rows[0].source}>Market History</a>.</p>
      </details>}
    </div>
  </section>;
}
