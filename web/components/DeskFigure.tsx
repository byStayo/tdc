"use client";

import { useId, useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import type { YieldSeries } from "@/lib/desk";
import type { Envelope, Positioning } from "@/lib/contracts";
import { instrumentReport } from "@/lib/instrument-reports";
import { dateLabel } from "@/lib/date-format";

const signed = (n: number) => (n > 0 ? "+" : "") + n.toLocaleString("en-US");

export function TreasuryChart({ series }: { series: YieldSeries[] }) {
  const [term, setTerm] = useState(10);
  const fill = useId();
  const selected = series.find(s => s.years === term) ?? series[0];
  if (!selected) return null;
  const { years, points, source } = selected;
  const end = points.at(-1)!;
  const delta = Math.round((end.value - points.at(-2)!.value) * 100);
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
        {series.map(s => <button key={s.years} aria-pressed={s.years === years}
          aria-label={s.years + "Y · " + s.years + "-year yield"} onClick={() => setTerm(s.years)}>{s.years}Y</button>)}
      </div>
    </div>
    <div className="yield-value" aria-live="polite">
      <span className="sr-only">{years}-year yield on {end.date}</span>
      <strong>{end.value.toFixed(2)}%</strong>
      <span>{signed(delta)} bp <span>since {dateLabel(points.at(-2)!.date, true)}</span></span>
    </div>
    <div className="yield-chart">
      <div className="yield-scale" aria-hidden="true">
        <span>{max.toFixed(2)}%</span>
        {max !== min && <span>{min.toFixed(2)}%</span>}
      </div>
    <svg className="yield-plot" viewBox="0 0 364 112" role="img"
      aria-label={`${years}-year yield. ${points.length} published observations from ${points[0].date} through ${end.date}, ranging from ${min.toFixed(2)} to ${max.toFixed(2)} percent.`}>
      <defs><linearGradient id={fill} x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".28" />
        <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
      </linearGradient></defs>
      {[10,54,98].map(y => <path key={y} d={`M4 ${y}H356`} stroke="var(--border)" strokeDasharray="3 4" />)}
      <path d={line + " V112 H4 Z"} fill={`url(#${fill})`} />
      <path d={line} stroke="currentColor" fill="none" strokeWidth="2.4" strokeLinejoin="round" />
      <circle cx="356" cy={coordinates.at(-1)![1]} r="5" fill="currentColor" stroke="var(--panel)" strokeWidth="2"/>
    </svg>
    </div>
    <figcaption><span>{dateLabel(points[0].date, true)}</span><span>{points.length} observations</span><time dateTime={end.date}>{dateLabel(end.date)}</time></figcaption>
    <div className="figure-source">
      <a href={source}>US Treasury <ArrowUpRight size={15}/></a>
      <details>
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
