"use client";

import { useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { panelBalance, type PanelRow } from "@/lib/consensus/directional-panel";
import type { Instrument } from "@/lib/consensus/types";
import { includesSentiSense, SentiSenseNotice } from "./SentiSenseNotice";
import { CommunityLinks, useCurrentCommunity } from "./CommunityPanel";
import s from "./DirectionalPanel.module.css";

const date = (value: string) => new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short",
}).format(new Date(value));
const categories = ["Positive", "Negative", "Neutral", "Social", "Pending"] as const;
type Category = typeof categories[number];

type PanelProps = { rows: PanelRow[]; instrument: Instrument; cutoff: string };

export default function DirectionalPanel(props: PanelProps) {
  const community = useCurrentCommunity();
  return <DirectionalReadings {...props} community={community} />;
}

export function DirectionalReadings({ rows, instrument, cutoff, community }: PanelProps & {
  community: ReturnType<typeof useCurrentCommunity>;
}) {
  const { active, loading } = community;
  const [filter, select] = useState<Category | "Everything" | null>(null);
  const reading = active?.readings.find(r => r.instrument === instrument);
  const social = reading?.distribution;
  const totals = panelBalance(rows);
  const reporting = totals.measured + Number(!!social);
  const scope = instrument === "MARKET" ? "Market" : instrument;
  const category = (row: PanelRow): Category => row.score === 1 ? "Positive" : row.score === -1 ? "Negative"
    : row.score === 0 ? "Neutral" : row.id === "social" && social ? "Social" : "Pending";
  const visible = rows.filter(row => filter === "Everything" || category(row) === filter);
  const net = totals.net === null ? "—" : (totals.net > 0 ? "+" : "") + totals.net;
  return <section className={s.panel} aria-label="Daily evidence balance">
    <div className={s.head}>
      <div>
        <div className={s.kicker}>{scope} · Daily research</div>
        <h2>{reporting} of {rows.length} families with data</h2>
      </div>
      <div className={s.net}><span>Net balance</span><b>{net}</b></div>
    </div>
    <div className={s.bar} aria-hidden>{categories.map(group => rows.filter(r => category(r) === group).map(r =>
      <i key={r.id} data-group={group} title={r.label}/>))}</div>
    <div className={s.filters} role="group" aria-label="Inspect daily readings">
      {categories.map(group => {
        const count = rows.filter(r => category(r) === group).length;
        return count || filter === group ? <button type="button" key={group} aria-pressed={filter === group}
          onClick={() => select(filter === group ? null : group)}><i data-group={group}/>{group} <b>{count}</b></button> : null;
      })}
      <button type="button" className={s.open} aria-expanded={filter !== null}
        onClick={() => select(filter === "Everything" ? null : "Everything")}>
        {filter === "Everything" ? "Close breakdown" : "See every family"} <ChevronDown size={15}/></button>
    </div>
    <p className={s.note}>{totals.measured} scored at {date(cutoff)}. Positive minus negative gives the balance.
      {social && active && <> Social adds a separate sample of {reading.participants} accounts through {date(active.endedAt)}.
        {reading.tone && <> Discussion tone was positive for {reading.tone.positive} and negative for {reading.tone.negative}.</>}
        {social.unclassified === reading.participants && " No explicit outlook was detected."}</>}
      {" "}{rows.filter(r => r.kind === "issued").length} of these readings count toward the published forecast.</p>
    {rows.some(r=>r.sources.some(includesSentiSense)) && <SentiSenseNotice className={s.note} />}
    {filter && <div className={s.list}>
      {visible.length === 0 && <p>This sample has expired or is unavailable.</p>}
      {visible.map(row => <div className={s.row} key={row.id}>
        <div><h3>{row.label}</h3><span className={s.status}><i data-group={category(row)}/>
          {category(row) === "Social" ? "Context only" : category(row)}
          {row.kind === "issued" && " · Published rule"}</span></div>
        <div>
          {row.id === "social" ? <p>{active && social && reading ?
            <>Bluesky · {reading.participants} accounts.{reading.tone && <> Discussion tone was positive for {reading.tone.positive}, negative for {reading.tone.negative} and unclear for {reading.participants - reading.tone.positive - reading.tone.negative}.</>} We found {social.upward} upward, {social.downward} downward and {social.mixed} mixed outlooks. {social.unclassified} posts had no clear outlook.
              {" "}The sample expires {date(active.expiresAt)}. It contributes no points.</> :
            loading ? "Checking the current sample…" : "No current sample meets the ten-account publication threshold for this view."}</p> :
            <p>{row.reason}</p>}
          {row.id === "social" && <CommunityLinks instrument={instrument} />}
          {row.sources.length > 0 && <details>
            <summary>{row.sources.length === 1 ? "Source" : row.sources.length + " sources"} · {Array.from(new Set(row.sources.map(v => v.observed.slice(0, 10)))).join(", ")}</summary>
            {row.sources.map(source => <div key={source.id} className={s.citation}>
              <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title} <ArrowUpRight size={13}/></a>
              <div>{source.observed.slice(0, 10)} · {source.attribution}</div>
              {source.id==="pmp-core-cpi-yoy" && <div>Converted to percentages · {" "}
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>
              </div>}
            </div>)}
          </details>}
        </div>
      </div>)}
    </div>}
  </section>;
}
