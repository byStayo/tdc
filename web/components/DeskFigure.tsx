"use client";

import { useId, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { YieldSeries } from "@/lib/desk";
import type { Envelope, Positioning } from "@/lib/contracts";
import { instrumentReport } from "@/lib/instrument-reports";
import { dateLabel } from "@/lib/date-format";
import ReaderChoice from "./ReaderChoice";
import ReaderInput from "./ReaderInput";

const signed = (n: number) => (n > 0 ? "+" : "") + n.toLocaleString("en-US");

export function TreasuryChart({ series }: { series: YieldSeries[] }) {
  const [term, setTerm] = useState(10);
  const [date, setDate] = useState<string|null>(null);
  const fill = useId();
  const selected = series.find(s => s.years === term) ?? series[0];
  if (!selected) return null;
  const { years, points, source } = selected;
  const match = date === null ? -1 : points.findIndex(p => p.date === date);
  const index = match >= 0 ? match : points.length - 1;
  function move(index: number) {
    if (points[index]) setDate(index === points.length - 1 ? null : points[index].date);
  }
  const end = points[index];
  const delta = index>0 ? Math.round((end.value-points[index-1].value)*100) : null;
  const values = points.map(p => p.value);
  const min = Math.min(...values), max = Math.max(...values);
  const coordinates = values.map((v, i) => [
    4 + (i / (values.length - 1)) * 352,
    max === min ? 54 : 98 - ((v - min) / (max - min)) * 88,
  ].map(n => n.toFixed(2)));
  const line = "M" + coordinates.map(point => point.join(",")).join(" L");
  return <figure className="desk-figure">
    <div className="figure-heading">
      <h3>US Treasury yields</h3>
      <div role="group" aria-label="Treasury maturity">
        {series.map(s => <ReaderChoice key={s.years} aria-pressed={s.years === years}
          aria-label={s.years + "Y · " + s.years + "-year yield"} onClick={() => setTerm(s.years)}>{s.years}Y</ReaderChoice>)}
      </div>
    </div>
    <div className="yield-value" aria-live="polite">
      <span className="sr-only">{years}-year yield on {end.date}</span>
      <strong>{end.value.toFixed(2)}%</strong>
      <span>{delta!==null?signed(delta)+" bp":"First reading"} <span>· {dateLabel(end.date)}</span></span>
    </div>
    <div className="yield-chart">
      <div className="yield-scale" aria-hidden="true">
        <span>{max.toFixed(2)}%</span>
        {max !== min && <span>{min.toFixed(2)}%</span>}
      </div>
    <div className="yield-picker">
    <svg className="yield-plot" viewBox="0 0 364 112" role="img"
      aria-label={`${years}-year yield. ${points.length} published observations from ${points[0].date} through ${points.at(-1)!.date}, ranging from ${min.toFixed(2)} to ${max.toFixed(2)} percent.`}>
      <defs><linearGradient id={fill} x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".28" />
        <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
      </linearGradient></defs>
      {[10,54,98].map(y => <path key={y} d={`M4 ${y}H356`} stroke="var(--border)" strokeDasharray="3 4" />)}
      <path d={line + " V112 H4 Z"} fill={`url(#${fill})`} />
      <path d={line} stroke="currentColor" fill="none" strokeWidth="2.4" strokeLinejoin="round" />
      {match>=0&&<path d={"M"+coordinates[index][0]+" 0 V112"} stroke="currentColor" opacity=".55" strokeDasharray="3 3"/>}
      <circle cx={coordinates[index][0]} cy={coordinates[index][1]} r="5" fill="currentColor" stroke="var(--panel)" strokeWidth="2"/>
    </svg>
    <ReaderInput type="range" min={0} max={points.length-1} step={1} value={index}
      aria-label="Inspect Treasury yield by date" aria-valuetext={dateLabel(end.date)+", "+end.value.toFixed(2)+" percent"}
      onValue={value=>move(Number(value))}
      onDoubleClick={()=>setDate(null)} onKeyDown={e=>{if(e.key==="Escape")setDate(null)}}/>
    </div>
    </div>
    <figcaption><span>{dateLabel(points[0].date, true)}</span><span>{points.length} readings</span><time dateTime={points.at(-1)!.date}>{dateLabel(points.at(-1)!.date,true)}</time></figcaption>
    {date && match < 0 && <p role="status">No {years}-year reading for {dateLabel(date)}. Showing the latest date.</p>}
    <div className="yield-hint" role="group" aria-label="Explore yield dates">
      <ReaderChoice aria-label="Previous yield reading" disabled={!index} onClick={()=>move(index-1)}><ChevronLeft size={20}/></ReaderChoice>
      {date === null ? <span>Drag or tap the chart</span> :
        <button type="button" aria-label="Back to latest reading" onClick={()=>setDate(null)}>Back to latest</button>}
      <button type="button" aria-label="Next yield reading" disabled={index===points.length-1} onClick={()=>move(index+1)}><ChevronRight size={20}/></button>
    </div>
    <div className="figure-source">
      <a href={source}>US Treasury <ArrowUpRight size={15}/></a>
      <details suppressHydrationWarning>
        <summary>View data <ChevronDown size={15}/></summary>
        <div tabIndex={0} role="region" aria-label={years + "-year yield observations"}>
          <table>
            <caption>{years}-year Treasury yield per published observation</caption>
            <thead><tr><th scope="col">Date</th><th scope="col">Yield</th></tr></thead>
            <tbody>{[...points].reverse().map(p => <tr key={p.date}><th scope="row">{dateLabel(p.date)}</th><td>{p.value.toFixed(2)}%</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  </figure>;
}

export function PositionFigure({ symbol, positions }: { symbol: string; positions?: Envelope<Positioning[]> }) {
  const report = instrumentReport(symbol);
  const row = report && positions?.data.find(item => item.contractCode === report.contractCode);
  if (!row) return null;
  const groups = ([
    ["Asset managers", row.assetManagerLong, row.assetManagerShort],
    ["Leveraged funds", row.leveragedLong, row.leveragedShort],
    ["Dealers", row.dealerLong, row.dealerShort],
  ] as const).map(([label, long, short]) => ({ label, net: long === null || short === null ? null : long - short }));
  const limit = Math.max(1, ...groups.map(group => Math.abs(group.net ?? 0)));
  return <figure className="desk-figure positions-figure">
    <div className="figure-heading"><h3>Net futures positions</h3><time dateTime={row.reportDate}>{dateLabel(row.reportDate)}</time></div>
    <p>{row.market} · Contracts</p>
    {groups.map(({label, net}) => <div key={label} className="position-line">
      <span>{label}</span><strong>{net === null ? "Unavailable" : signed(net)}</strong>
      <div aria-hidden="true">{net !== null && <i data-negative={net < 0} style={{width: Math.abs(net) * 50 / limit + "%"}} />}</div>
    </div>)}
    <p>Long minus short. Related futures positions are separate from ETF flows.</p>
    <a href="https://publicreporting.cftc.gov/Commitments-of-Traders/TFF-Futures-Only/gpe5-46if">CFTC futures report <ArrowUpRight size={15}/></a>
  </figure>;
}
