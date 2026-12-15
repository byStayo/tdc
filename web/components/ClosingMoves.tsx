"use client";
import { useState } from "react";
import { ArrowRight, ChevronRight, ChevronDown } from "lucide-react";
import MarketMark from "./MarketMark";
import Link from "./PublicationLink";
import ReaderChoice from "./ReaderChoice";
import type { Instrument } from "@/lib/consensus/types";
import { type closingMoves, moveCaption, signedReturn, hundredDollars, periods } from "@/lib/market-moves";
import { INSTRUMENT_REPORTS } from "@/lib/instrument-reports";
import { deskUrl } from "@/lib/desk";
import { dateLabel } from "@/lib/date-format";
import s from "./ClosingMoves.module.css";

export default function ClosingMoves({rows, instrument, select, period, setPeriod, historical}:{
  rows:ReturnType<typeof closingMoves>; instrument:Instrument; select:(symbol:Instrument)=>void;
  period:0|1|2; setPeriod:(p:0|1|2)=>void; historical:boolean;
}) {
  const story=moveCaption(rows,instrument,period);
  const [example,setExample] = useState(false);
  const focus = story?.focus;
  const duration = periods[period] + (period === 0 ? " trading day" : " trading days");
  const scale=Math.max(.1,...rows.map(row=>Math.abs(row.values[period])));
  const isMarket=instrument==="MARKET";
  return <section aria-label="Closing moves" className={s.close}>
    <div className={s.lead}>
      <div className={s.when}>{focus && <><MarketMark symbol={focus.symbol}/><b>{focus.symbol}</b><span>·</span></>}
        {rows.length ? <>Market close <span>·</span> <time dateTime={rows[0].session}>{dateLabel(rows[0].session)}</time></> : "Market overview"}</div>
      <div aria-live="polite" aria-atomic="true">
        {focus ? <h2>{focus.name} <em data-move={Math.sign(focus.change)}>{focus.action}</em></h2>
          : <h2>{story?.title ?? (isMarket?"Market outlook":instrument+" outlook")}</h2>}
        <p>{example && focus
          ? <>Over the last {period===0?"trading day":duration}, $100 in {focus.symbol} would have ended at about <b>{hundredDollars(focus.change)}</b> before taxes and trading costs.</>
          : story?.description ?? "This edition has no verified closing comparison for this selection. You can still explore its published signals."}</p>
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
            onClick={()=>setPeriod(i as 0|1|2)}>{days} {days===1?"day":"days"}</ReaderChoice>)}
        </div>}
      </div>
      <div role="group" aria-label="Instrument">
        {INSTRUMENT_REPORTS.map(fund=>{
          const row = rows.find(r=>r.symbol===fund.symbol);
          const change = row?.values[period];
          const selected = fund.symbol===instrument;
          const nameId = "fund-name-"+fund.symbol, returnId = "fund-return-"+fund.symbol;
          return <div key={fund.symbol} className={s.row} data-market={fund.symbol} data-flat={change===0} data-down={change!==undefined && change<0} data-selected={selected}>
            <span className={s.fund}>
              <MarketMark symbol={fund.symbol}/>
              <ReaderChoice aria-pressed={selected} aria-describedby={nameId+" "+returnId}
                onClick={()=>select(selected?"MARKET":fund.symbol)}>{fund.symbol}</ReaderChoice>
              <span id={nameId}>{fund.name}</span>
            </span>
            <span aria-hidden="true" className={s.track}>
              {change!==undefined&&<i style={{width:Math.abs(change)/scale*49+"%"}}/>}
            </span>
            <strong id={returnId} className={change===undefined?s.absent:s.value}>
              {change===undefined?"No data":<>{example ? <><span className="sr-only">From $100 to about </span>{hundredDollars(change)}</> : signedReturn(change)}
                <span className="sr-only"> over {duration}</span></>}
            </strong>
            <ChevronRight aria-hidden="true" size={15}/>
          </div>;
        })}
      </div>
      {!!rows.length && <div className={s.foot}>
        <details suppressHydrationWarning>
          <summary>How to read this <ChevronDown size={14} aria-hidden="true"/></summary>
          <p>An <a href="https://www.investor.gov/introduction-investing/investing-basics/glossary/exchange-traded-fund-etf">ETF</a> is a fund you can buy and sell like a stock. Pick a fund to see its own outlook. The bars start at zero. Left means a loss, right means a gain.</p>
          <p>Returns compare closing prices over {duration} and include cash distributions. The longest bar is the biggest move. The $100 example uses rounded returns before taxes and trading costs. Source <a href={rows[0].source}>Market History</a>.</p>
        </details>
        <ReaderChoice role="switch" aria-checked={example} onClick={()=>setExample(!example)}>$100 example <i aria-hidden="true"/></ReaderChoice>
      </div>}
    </div>
  </section>;
}
