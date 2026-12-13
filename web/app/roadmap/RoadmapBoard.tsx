"use client";

import ModelEvidence from "./ModelEvidence";
import OutcomeHistory from "./OutcomeHistory";
import DirectionalPanel from "@/components/DirectionalPanel";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ChevronDown, ArrowUpRight, ArrowRight } from "lucide-react";
import { INSTRUMENTS, HORIZONS, type Family } from "@/lib/consensus/types";
import type { SessionMonitor } from "@/lib/consensus/session-monitor";
import type { Roadmap } from "@/scripts/product-roadmap";
import s from "./roadmap.module.css";

type Row = Roadmap["views"][number]["families"][number];
type Stage = Row["stage"];
const labels = { voting: "Voting", context: "Observation only", missing: "Missing" } as const;
const states = ["voting", "context", "missing"] as const;
const sourceStatus = { available: "Current", unavailable: "Unavailable", stale: "Stale", not_formed: "Pending" };
const horizons = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };
const steps: Record<Family, string> = {
  social: "Restore X search and Instagram caption access. Verify consent, meet the sample minimum and test classifications against independent labels.",
  retail: "Test each new NY Fed household outlook against the next eligible equity ETF session.",
  institutions: "Test changes in long-term Treasury dealer holdings against TLT. Weekly positioning alone cannot supply a daily vote.",
  options: "Test volatility across maturities for SPY. Compare option turnover with the put premium for the other four ETFs.",
  technicals: "Verify the price history and corporate actions for the one-day and five-day equity trend comparison.",
  premarket: "Verify the previous premarket move and closing range before the next open. Test both against that session’s outcome.",
  events: "Test inflation odds against the next SPY session and Treasury auction spreads against the next TLT session.",
  analysts: "Capture consecutive analyst reports and test the change in upgrades versus downgrades against SPY.",
  news: "Test payroll revisions against the original jobs figure and the next eligible TLT session.",
  earnings: "Match original AMD and NVIDIA guidance to filed results before testing the effect on QQQ.",
  liquidity: "Verify a liquidity rule for this instrument and time horizon. The equity rule excludes TLT.",
  rates: "Check the required changes in Treasury yields for this fund and horizon.",
  fx: "Verify a currency rule for this instrument and time horizon. The equity dollar rule excludes TLT.",
  international: "Compare Taiwan semiconductor returns with the broad Taiwan index before testing the next QQQ session.",
  capital: "Match each fund’s ETFIQ flows to its prior NAV and compare them with flows across peer funds.",
};
const date = (iso: string, clock = false) => {
  const day = iso.length === 10;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: day ? "UTC" : "America/New_York",
    ...(clock && { year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) }).format(new Date(iso));
};
const signed = (score: number, places = 3) => (score > 0 ? "+" : "") + score.toFixed(places);
const stageOrder = (a: Row, b: Row) => states.indexOf(b.stage) - states.indexOf(a.stage);
const archive = (id: string) => "/consensus/" + id + ".json";

type Check = Roadmap["dailyRules"][number];
const ruleLabels = {
  calendar: "Waiting for a release", missing: "Input missing", review: "Check inputs",
  dated: "Dated input", retired: "Test closed", voting: "Contributing",
} satisfies Record<Check["state"], string>;
function RuleDetail({check}: {check: Check}) {
  return <div className={s.ruleDetail}>
    <div>
      <strong>{check.provider}</strong>
      <span>{ruleLabels[check.state]}</span>
      {check.sourceDate && <span>Source · {date(check.sourceDate)}</span>}
      {check.target && <span>Opening · {date(check.target)}</span>}
    </div>
    <div><strong>What the rule measures</strong><p>{check.method}</p>
      {check.state !== "voting" && check.state !== "retired" && <p>
        {check.scope === "MARKET" ? "The same reading must improve results for SPY, QQQ, IWM and DIA in separate tests." :
          "The reading must improve results in a separate " + check.scope + " test."}
        {" "}Each test needs 300 training, 100 validation and 100 reserved observations. A passing rule also needs review.</p>}
    </div>
  </div>;
}

function Checks({ monitor }: { monitor: SessionMonitor }) {
  const complete = monitor.funds.filter(f => f.regular && f.premarket).length;
  const expires = monitor.funds.find(f => f.premarket)?.premarket?.expiresAt;
  return <section className={s.section} id="connections">
    <div className={s.heading}><div><span className={s.kicker}>Feed checks · {date(monitor.checkedAt, true)}</span>
      <h2>Previous session</h2></div><strong>{complete} of {monitor.funds.length} ETFs returned both readings</strong></div>
    {!complete && <p>No fund has both session checks in this issue. Missing readings remain open.</p>}
    <p>These checks use separate regular and extended hours from <a href="https://getmarkethistory.com/docs/bars/">Market History</a>.
      The premarket change runs from the first to the last trade in the 4–9:29 a.m. Eastern window. The regular reading compares the open with the close.</p>
    <div className={s.checks}>{monitor.funds.map(({fund, regular, premarket}) => <div key={fund}>
      <h3>{fund}<small>{regular || premarket ? date((regular ?? premarket)!.session) : "Pending"}</small></h3>
      <div>Premarket <b>{premarket ? signed(premarket.changePct, 1) + "%" : "—"}</b></div>
      <div>Regular <b>{regular ? regular.direction > 0 ? "Up" : regular.direction < 0 ? "Down" : "Flat" : "—"}</b></div>
    </div>)}</div>
    <p className={s.note}>Historical checks only. {expires && <>The premarket window closes for use on {date(expires, true)}. </>}
      Outcome approval separately requires session verification and the correct split and dividend treatment.</p>
  </section>;
}

function PriceGaps({ report }: { report: Roadmap["priceGaps"] }) {
  if (!report || (!report.records && !report.awaitingReview)) return null;
  const missing = report.rows.filter(row => row.missing.length);
  const peak = Math.max(1, ...missing.flatMap(row => row.missing.map(m => m.affected)));
  const label = new Intl.DateTimeFormat("en-US", { month:"short", day:"numeric", year:"numeric", timeZone:"UTC" });
  return <div className={s.gaps} id="price-evidence">
    <h3>{report.records ? `${report.records} missing ETF ${report.records === 1 ? "record" : "records"}` : "Price review pending"}</h3>
    {report.records > 0 && <p>Each record covers one ETF on one trading day. The bars count forecasts that need that date.
      Some forecasts need several dates, so the counts overlap.</p>}
    {missing.map(row => {
      const days = [...row.missing].sort((a,b) => b.affected - a.affected || a.session.localeCompare(b.session));
      return <details key={row.instrument} className={s.gapFund}>
        <summary><b>{row.instrument}</b><span>{days.length === 1 ? label.format(new Date(days[0].session)) :
          days.length + " dates"}</span><span>{row.due - row.windowReview} {row.due - row.windowReview === 1 ? "forecast" : "forecasts"}</span>
          <ChevronDown size={16} aria-hidden="true"/></summary>
        <ul aria-label={row.instrument + " forecasts affected by date"}>
          {days.map(day => <li key={day.session}>
            <time dateTime={day.session}>{label.format(new Date(day.session))}</time>
            <span aria-hidden="true"><i style={{width: (day.affected / peak * 100) + "%"}}/></span>
            <b>{day.affected}</b>
          </li>)}
        </ul>
      </details>;
    })}
    {report.awaitingReview > 0 && <p>{report.awaitingReview} more {report.awaitingReview === 1 ? "forecast needs" : "forecasts need"} a complete, independently checked price window from one approved source.</p>}
  </div>;
}

function Validation({ data }: { data: Roadmap }) {
  return <section className={s.section} id="validation">
    <div className={s.heading}><div><span className={s.kicker}>Evaluation · {date(data.evaluated, true)}</span>
      <h2>Model validation</h2></div><strong>{data.models.filter(m => m.active).length} of {data.models.length} models active</strong></div>
    <p>Of {data.targets} archived targets, {data.settled} have verified outcomes, {data.due} need price evidence and {data.awaiting} have yet to reach their close.
      {data.calendarMissing > 0 && <> Another {data.calendarMissing} need calendar coverage.</>} The evaluator selected {data.selected} outcomes, including {data.calls} calls.</p>
    <ModelEvidence models={data.models}/>
    <table className={s.matrix}>
      <caption>Eligible observations / required minimum</caption>
      <thead><tr><th scope="col">ETF</th>{HORIZONS.map(h => <th key={h} scope="col">{horizons[h]}</th>)}<th scope="col">Prices due</th></tr></thead>
      <tbody>{INSTRUMENTS.filter(f => f !== "MARKET").map(fund => {
        const models = data.models.filter(m => m.instrument === fund);
        return <tr key={fund}><th scope="row">{fund}</th>
          {models.map(m => <td key={m.horizon} title={m.due + " targets need prices"}>
            <b>{m.samples}</b> / {m.minimum}{m.active && <span> Active</span>}</td>)}
          <td>{models.reduce((n, m) => n + m.due, 0)}</td></tr>;
      })}</tbody>
    </table>
    <p className={s.note}>Only eligible, distinct sessions count. Each model needs training, validation and an untouched final test.
      The minimum applies to the model. Each new voting rule requires its own review.</p>
    <OutcomeHistory sessions={data.sessions} noIssue={data.noIssue}/>
    <PriceGaps report={data.priceGaps}/>
  </section>;
}

export default function RoadmapBoard({ data, monitor }: { data: Roadmap; monitor: SessionMonitor }) {
  const params = useSearchParams();
  const [filter, setFilter] = useState<Stage | "all" | "changed" | "study" | "dated" | "needed">("all");
  const instrument = INSTRUMENTS.find(v => v === params.get("scope")) ?? "MARKET";
  const horizon = HORIZONS.find(v => v === params.get("horizon")) ?? "daily";
  const view = data.views.find(v => v.instrument === instrument && v.horizon === horizon)!;
  const count = (stage: Stage) => view.families.filter(f => f.stage === stage).length;
  const change = (f: Row) => f.before !== null && f.before !== f.stage;
  const changed = view.families.filter(change);
  const previous = data.previous;
  const studyFunds = (family: Family) => INSTRUMENTS.filter(symbol => data.studyScope.some(row =>
    row.family === family && row.instrument === symbol && row.horizon === horizon));
  const inStudy = (row: Row) => instrument === "MARKET" ? studyFunds(row.id).length > 0 : studyFunds(row.id).includes(instrument);
  const studies = view.families.filter(inStudy);
  const dailyFilter = horizon === "daily" && filter === "study";
  const rules = horizon==="daily" ? data.dailyRules.filter(r=>r.scope===instrument && r.state!=="retired" && r.state!=="voting") : [];
  const forRow = (f: Row) => rules.find(r=>r.family===f.id);
  const dated = rules.filter(r=>r.state==="dated").length;
  const nextOpen = rules[0]?.target;
  const shown = view.families.filter(f => {
    const test=forRow(f);
    if(filter==="dated" || filter==="needed")return horizon!=="daily" || (!!test && (test.state==="dated")===(filter==="dated"));
    if(filter==="study")return !dailyFilter || inStudy(f);
    return filter==="all" || (filter==="changed" ? change(f) : f.stage===filter);
  }).sort(stageOrder);
  const inputs = data.inputs.filter(i => i.instruments.includes(instrument));
  function select(key: string, value: string) {
    const url = new URL(window.location.href);
    url.searchParams.set(key, value);
    window.history.replaceState(null, "", url);
    setFilter("all");
  }
  return <main id="progress" className={s.main}>
    <div className={s.heading}>
      <div><span className={s.kicker}>Issued {date(data.issued, true)}</span>
        <h1>Product roadmap</h1></div>
      <div className={s.controls}>
        <select aria-label="Market or ETF" value={instrument} onChange={e => select("scope", e.target.value)}>
          {INSTRUMENTS.map(v => <option key={v} value={v}>{v === "MARKET" ? "Market" : v}</option>)}
        </select>
        <div className={s.switcher} role="group" aria-label="Forecast horizon">
          {HORIZONS.map(h => <button key={h} aria-pressed={h === horizon} onClick={() => select("horizon", h)}>{horizons[h]}</button>)}
        </div>
      </div>
    </div>
    {horizon === "daily" && <DirectionalPanel key={instrument} instrument={instrument} cutoff={data.cutoff}
      rows={data.directions.instruments.find(item => item.instrument === instrument)!.rows} />}
    <section className={s.overview} aria-label="Progress for selected forecast">
      <div>
        <div className={s.total} aria-live="polite"><strong>{view.voting}<span> / {view.families.length}</span></strong> families voting</div>
        <div className={s.rail} aria-hidden="true">{states.flatMap(stage => view.families.filter(f => f.stage === stage).map(f =>
          <span className={s[stage]} title={f.label + " · " + labels[stage]} key={f.id}/>))}</div>
        <div className={s.legend}>{states.map(stage => <span key={stage}><i className={s[stage]} />{count(stage)} {labels[stage].toLowerCase()}</span>)}</div>
      </div>
      <div className={s.summary}><h2>{view.abstain ? "Call withheld" : "Call issued"}</h2>
        <p>{inputs.filter(i => i.status === "available").length} of {inputs.length} inputs were current.
          {" "}{count("context")} families had data without an eligible directional rule for this view.
          {changed.length > 0 && <> Since the previous issue, {new Intl.ListFormat("en-US").format(changed.map(f => f.label))} changed status.</>}</p>
        <details><summary>How this was decided</summary>
          <p>Each family gets one equal vote. A score of zero is a neutral vote. A missing score carries no vote.
            Observation coverage averages the share of current inputs within each family and reached {(view.coverage * 100).toFixed(1)}%.</p>
          {view.reasons.length > 0 && <ul>{view.reasons.map(r => <li key={r}>{r}</li>)}</ul>}
          <a href={archive(data.edition)}>See saved forecast <ArrowUpRight size={13}/></a>
        </details>
      </div>
    </section>
    <nav className={s.jump} aria-label="On this roadmap">
      <a href="#families">Signal families</a><a href="#connections">Feed checks</a><a href="#validation">Model validation</a><a href="#outcomes">Outcomes</a>
    </nav>
    <section id="families" className={s.section}>
      <div className={s.heading}><div><span className={s.kicker}>Progress by family</span>
        <h2>What still needs work</h2></div>
        <div className={s.filters} role="group" aria-label="Filter families">
          {(["all", "missing", "context", "voting", "changed"] as const).map(f => <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f}>
            {f === "all" ? "All" : f === "changed" ? "Changed" : labels[f]} <span>{f === "all" ? view.families.length : f === "changed" ? changed.length : count(f)}</span>
          </button>)}
          {horizon === "daily" && <button onClick={()=>setFilter("study")} aria-pressed={dailyFilter}>Forward tests <span>{studies.length}</span></button>}
        </div>
      </div>
      <p>{previous && <>{changed.length} {changed.length === 1 ? "family changed" : "families changed"} status since <a href={archive(previous.id)}>{date(previous.issued, true)}</a>. </>}
        Expand a family for its sources and the evidence behind its status.</p>
      {rules.length>0 && <div className={s.testTools} role="group" aria-label="Daily test inputs">
        <div><strong>{nextOpen ? "Opening on "+date(nextOpen) : "Calendar pending"}</strong>
          <span>{dated} of {rules.length} proposed rules have dated inputs in this issue. These checks add no votes.</span></div>
        <div>{(["dated","needed"] as const).map(key=><button key={key} aria-pressed={filter===key}
          onClick={()=>setFilter(filter===key?"all":key)}>
          {key==="dated"?"Dated inputs":"Still needed"} <b>{key==="dated"?dated:rules.length-dated}</b></button>)}</div>
      </div>}
      <div className={s.table} key={instrument + horizon}>
        <div aria-hidden="true" className={s.columns}><span>Signal family</span><span>Status</span><span>Current</span>
          <span>{date(data.dates[0].issued)} → {date(data.issued)}</span><span>Next step or vote</span></div>
        {shown.map(f => {
          const sources = inputs.filter(i => i.family === f.id);
          const voting = f.contributors.map(id => sources.find(i => i.id === id)!.title);
          const funds = studyFunds(f.id);
          const hasStudy = inStudy(f);
          const test = forRow(f);
          const next = test && !dailyFilter ? test.reason
            : f.id === "options" && horizon === "daily" && instrument !== "MARKET"
            ? instrument === "SPY" ? "Test the gap between short and long volatility against the VIX rank."
              : "Test whether option trading relative to open interest adds information beyond the put premium."
            : steps[f.id];
          return <details className={s.row} key={f.id}>
            <summary>
              <strong>{f.label}</strong>
              <span className={s.status}><i className={s[f.stage]}/>{labels[f.stage]}</span>
              <span className={s.count}>{f.current} / {f.expected}<small> current</small></span>
              <span className={s.timeline} role="img" aria-label={f.stages.map((stage,i) => date(data.dates[i].issued) + " " + labels[stage]).join(", ")}>
                {f.stages.map((stage,i) => <i className={s[stage]} key={data.dates[i].id} title={date(data.dates[i].issued) + " · " + labels[stage]}/>)}
              </span>
              <span className={s.action}>{dailyFilter ? <>Daily test · {funds.join(", ")}<br/>{next}</> : f.score === null ? next : <>Score {signed(f.score)} from {voting.length} {voting.length === 1 ? "reading" : "readings"}.</>}</span>
              <ChevronDown className={s.chevron} size={16} aria-hidden="true"/>
            </summary>
            <div className={s.inside}>
              {test && <RuleDetail check={test}/>}
              {change(f) && <p>The previous issue marked this family “{labels[f.before!]}”.</p>}
              {voting.length > 0 ? <p>Contributing inputs include {voting.join(", ")}.</p> :
                <p>{hasStudy ? `Separate research study for ${new Intl.ListFormat("en-US").format(funds)}.` :
                  f.id === "social" ? "Social stays outside the vote. An aggregate requires at least ten eligible authors." : test ? null : "No eligible score for this instrument and horizon."}</p>}
              {f.id==="social" && <a href="/community/review">Contribute a Bluesky post for private review <ArrowRight size={14}/></a>}
              {["technicals","premarket"].includes(f.id) && <a href="#connections">Review the separate session checks <ArrowRight size={14}/></a>}
              <ul>{sources.map(input => <li key={input.id}>
                <span><strong>{input.title}</strong>{input.provider && <small>
                  {input.url ? <a href={input.url}>{input.provider} <ArrowUpRight size={12}/></a> : input.provider}</small>}</span>
                <span>{input.observed ? input.observed.slice(0,10) : "No observation"}</span>
                <span>{f.contributors.includes(input.id) ? "Voting" : sourceStatus[input.status]}{input.retained && " · retained"}</span>
              </li>)}</ul>
            </div>
          </details>;
        })}
        {shown.length === 0 && <p className={s.empty}>No families match this filter. <button onClick={() => setFilter("all")}>Show all families</button></p>}
      </div>
      <p className={s.note}>Each strip shows the last issue on each of {data.dates.length} publication dates under the same rules, oldest first.
        { " " }{data.studyScope.length} separate ETF research tests cover {data.studies.length} families. Use Forward tests to see these alongside the proposed rules.</p>
    </section>
    <Checks monitor={monitor}/>
    <Validation data={data}/>
    <div className={s.foot}><span>{data.editions} editions · {data.reports.current} of {data.reports.checked} reports current at evaluation</span>
      <a href="/research/connections.html">Full connection chart ↗</a><a href="/research/roadmap.json">Roadmap data ↗</a></div>
  </main>;
}
