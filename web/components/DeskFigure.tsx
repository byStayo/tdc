"use client";

import { memo, useId, useMemo, useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { YieldSeries } from "@/lib/desk";
import type { Envelope, Positioning } from "@/lib/contracts";
import { instrumentReport } from "@/lib/instrument-reports";
import { dateLabel } from "@/lib/date-format";
import ReaderChoice from "./ReaderChoice";
import ReaderInput from "./ReaderInput";

const signed = (n: number) => (n > 0 ? "+" : "") + n.toLocaleString("en-US");

// The full table stays in the initial HTML for keyboard users and search.
// Scrubbing the plot changes the marker, never the published observations.
const ObservationTable = memo(function ObservationTable({ series }: { series: YieldSeries }) {
  const { years, points } = series;
  return (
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
  );
});

function yieldPlot(points: YieldSeries["points"]) {
  const values = points.map(p => p.value);
  const min = Math.min(...values), max = Math.max(...values);
  const coordinates = values.map((v, i) => [
    4 + (i / Math.max(1, values.length - 1)) * 352,
    max === min ? 54 : 98 - ((v - min) / (max - min)) * 88,
  ].map(n => n.toFixed(2)));
  const line = "M" + coordinates.map(point => point.join(",")).join(" L");
  return { min, max, coordinates, line };
}

export function TreasuryChart({ series }: { series: YieldSeries[] }) {
  const [term, setTerm] = useState(10);
  const [date, setDate] = useState<string|null>(null);
  const [preview, setPreview] = useState<number|null>(null);
  const fill = useId();
  const selected = series.find(s => s.years === term) ?? series[0];
  const plot = useMemo(() => selected?.points.length ? yieldPlot(selected.points) : null, [selected]);
  if (!plot) return null;
  const { years, points, source } = selected;
  const match = date === null ? -1 : points.findIndex(p => p.date === date);
  const index = match >= 0 ? match : points.length - 1;
  function move(index: number) {
    setPreview(null);
    if (points[index]) setDate(index === points.length - 1 ? null : points[index].date);
  }
  // Use the same inset as the SVG. A hover never changes the date selected
  // by the slider, so leaving the plot returns to the reader's selection.
  function pointAt(plot: HTMLElement, clientX: number) {
    const { left, width } = plot.getBoundingClientRect();
    const x = ((clientX - left) / width * 364 - 4) / 352;
    return Math.round(Math.min(1, Math.max(0, x)) * (points.length - 1));
  }
  const shown = preview !== null && points[preview] ? preview : index;
  const end = points[shown];
  const delta = shown>0 ? Math.round((end.value-points[shown-1].value)*100) : null;
  const Direction = delta && delta < 0 ? ArrowDownRight : delta && delta > 0 ? ArrowUpRight : ArrowRight;
  const { min, max, coordinates, line } = plot;
  return <figure className="desk-figure rates-figure">
    <div className="figure-heading">
      <h3>US Treasury yields</h3>
      <time dateTime={end.date}>{dateLabel(end.date)}</time>
    </div>
    <div className="yield-terms" role="group" aria-label="Treasury maturity">
        {series.map(s => <ReaderChoice key={s.years} aria-pressed={s.years === years}
          onClick={() => { setPreview(null); setTerm(s.years); }}>{s.years} years</ReaderChoice>)}
    </div>
    <div className="yield-value" aria-live={preview === null ? "polite" : "off"}>
      <span className="sr-only">{years}-year yield on {end.date}</span>
      <strong>{end.value.toFixed(2)}%</strong>
      {delta === null ? <span>First reading</span> : <span className="yield-change">
        <Direction size={21} aria-hidden="true"/>
        <span>{delta < 0 ? "Down" : delta > 0 ? "Up" : "Flat"} from {points[shown-1].value.toFixed(2)}%</span>
        <span>{dateLabel(points[shown-1].date,true)} · {signed(delta)} bp</span>
      </span>}
    </div>
    <div className="yield-chart">
      <div className="yield-scale" aria-hidden="true">
        <span>{max.toFixed(2)}%</span>
        {max !== min && <span>{min.toFixed(2)}%</span>}
      </div>
    <div className="yield-picker"
      onPointerMove={event => {
        if (event.pointerType === "mouse" && !event.buttons) setPreview(pointAt(event.currentTarget, event.clientX));
      }}
      onPointerDown={() => setPreview(null)}
      onPointerLeave={() => setPreview(null)}
      onPointerCancel={() => setPreview(null)}>
    <svg className="yield-plot" viewBox="0 0 364 112" role="img"
      aria-label={`${years}-year yield. ${points.length} published observations from ${points[0].date} through ${points.at(-1)!.date}, ranging from ${min.toFixed(2)} to ${max.toFixed(2)} percent.`}>
      <defs><linearGradient id={fill} x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".48" />
        <stop offset=".7" stopColor="var(--plot-mid)" stopOpacity=".28" />
        <stop offset="1" stopColor="var(--plot-mid)" stopOpacity="0" />
      </linearGradient></defs>
      {[10,54,98].map(y => <path key={y} d={`M4 ${y}H356`} stroke="var(--border)" strokeDasharray="3 4" />)}
      <path d={line + " V112 H4 Z"} fill={`url(#${fill})`} />
      <path d={line} stroke="currentColor" fill="none" strokeWidth="2.7" strokeLinejoin="round" strokeLinecap="round" />
      {(match>=0 || preview!==null)&&<path d={"M"+coordinates[shown][0]+" 0 V112"} stroke="currentColor" opacity=".55" strokeDasharray="3 3"/>}
      <circle cx={coordinates[shown][0]} cy={coordinates[shown][1]} r="11" fill="currentColor" opacity=".22"/>
      <circle cx={coordinates[shown][0]} cy={coordinates[shown][1]} r="5" fill="currentColor" stroke="var(--text)" strokeWidth="2"/>
    </svg>
    <ReaderInput type="range" min={0} max={points.length-1} step={1} value={index}
      aria-label="Inspect Treasury yield by date" aria-valuetext={dateLabel(points[index].date)+", "+points[index].value.toFixed(2)+" percent"}
      onValue={value=>move(Number(value))}
      onClick={e=>{if(e.detail && window.matchMedia("(hover: hover)").matches)move(pointAt(e.currentTarget,e.clientX))}}
      onDoubleClick={()=>move(points.length-1)} onKeyDown={e=>{setPreview(null);if(e.key==="Escape")setDate(null)}}/>
    </div>
    </div>
    <figcaption><span>{dateLabel(points[0].date, true)}</span><span>{points.length} readings</span><time dateTime={points.at(-1)!.date}>{dateLabel(points.at(-1)!.date,true)}</time></figcaption>
    {date && match < 0 && <p role="status">No {years}-year reading for {dateLabel(date)}. Showing the latest date.</p>}
    <div className="yield-hint" role="group" aria-label="Explore yield dates">
      <ReaderChoice aria-label="Previous yield reading" disabled={!index} onClick={()=>move(index-1)}><ChevronLeft size={20}/></ReaderChoice>
      {date === null ? <span><span className="yield-touch">Drag or tap the chart</span><span className="yield-mouse">Hover to preview · Click to keep</span><span className="yield-keys">Use ← or → to change date</span></span> :
        <button type="button" aria-label="Back to latest reading" onClick={()=>{setPreview(null);setDate(null)}}>Back to latest</button>}
      <button type="button" aria-label="Next yield reading" disabled={index===points.length-1} onClick={()=>move(index+1)}><ChevronRight size={20}/></button>
    </div>
    <div className="figure-source">
      <a href={source}>US Treasury <ArrowUpRight size={15}/></a>
      <ObservationTable series={selected} />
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
    <div className="figure-heading"><h3>Futures by group</h3><time dateTime={row.reportDate}>{dateLabel(row.reportDate)}</time></div>
    <p>{row.market} · Net contracts</p>
    <div className="position-key" aria-hidden="true"><span>← Sell (short)</span><span>Buy (long) →</span></div>
    {groups.map(({label, net}) => <div key={label} className="position-line">
      <span>{label}</span><strong data-side={net ? (net<0 ? "sell" : "buy") : undefined}>
        {net === null ? "Unavailable" : net === 0 ? "Even" : Math.abs(net).toLocaleString("en-US")+(net < 0 ? " short" : " long")}
      </strong>
      <div aria-hidden="true">{net !== null && <i data-negative={net < 0} style={{width: Math.abs(net) * 50 / limit + "%"}} />}</div>
    </div>)}
    <p>Buy (long) minus sell (short). These are futures contracts, separate from money moving in or out of {symbol}.</p>
    <a href="https://publicreporting.cftc.gov/Commitments-of-Traders/TFF-Futures-Only/gpe5-46if">CFTC futures report <ArrowUpRight size={15}/></a>
  </figure>;
}
