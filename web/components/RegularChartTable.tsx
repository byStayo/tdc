import type { Signal } from "@/lib/consensus/types";
import {HOUR_SIDES,RETRACEMENT_ZONES} from "@/lib/consensus/regular-chart-labels";
import s from "./RegularChartTable.module.css";

const percent = (n:number) => Math.abs(n).toFixed(1)+"%";
const change = (n:number) => (n<0?"−":n>0?"+":"")+percent(n);

export default function RegularChartTable({rows,session}:{rows:Signal[];session:string}){
  if(!rows.length)return null;
  const limit=Math.max(1,...rows.map(row=>Math.ceil(Math.abs(row.metrics[2].value))));
  return <section className={s.panel} aria-label="Regular session comparisons">
    <header>
      <h3>How the session ended</h3>
      <time dateTime={rows[0].metrics[0].date}>{session}</time>
    </header>
    <div className={s.header} aria-hidden="true">
      <span>Fund</span><span>20-session change</span><span>Close vs. first hour</span>
      <span>Daily volatility</span><span>Retracement</span>
    </div>
    <ul>
      {rows.map(row=>{
        const [width,side,movement,volatility,direction,band]=row.metrics.map(m=>m.value);
        return <li key={row.id}>
          <strong>{row.instruments[0]}</strong>
          <div className={s.change} data-direction={Math.sign(movement)}>
            <span className={s.track} aria-hidden="true">
              <i style={{width:Math.abs(movement)/limit*50+"%"}}/>
            </span>
            <span><small>20 sessions</small> {change(movement)}</span>
          </div>
          <div><small>Close vs. first hour</small>{HOUR_SIDES[side+1]} <span>· {percent(width)} range</span></div>
          <div><small>Daily volatility</small>{percent(volatility)}</div>
          <div><small>Retracement</small>{RETRACEMENT_ZONES[band]} <span>· {direction===1?"upswing":"downswing"}</span></div>
        </li>;
      })}
    </ul>
    <details>
      <summary>How to read these numbers</summary>
      <p>Each bar starts at zero and extends toward a gain or a loss on a shared scale of ±{limit}%.
        Returns include cash distributions. Volatility measures the typical size of a daily move over the same 20 sessions.</p>
      <p>The first hour runs from 9:30 to 10:30 a.m. New York time. We divide the difference between its high and low by the opening price, then compare the final regular trade with that range.</p>
      <p>The last high and low of the preceding 20 sessions define a price swing. Its retracement shows how much of that move the latest close gave back, grouped by Fibonacci levels. These observations carry no vote.</p>
      <p><a href={rows[0].source.url}>Market History</a> supplies consolidated trades. Distribution records come from {new Intl.ListFormat("en").format([...new Set(rows.map(r=>r.source.name.replace("Market History and ","")))])}. Calculations by The Daily Consensus.</p>
    </details>
  </section>;
}
