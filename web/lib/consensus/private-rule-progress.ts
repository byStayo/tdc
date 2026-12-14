import { REVIEWED_EXCHANGE_THROUGH } from "./exchange-calendar.ts";
import { possibleDates, trialCalendar } from "./daily-trial-calendar.ts";
import type {DailyRuleBoard} from "./daily-rule-board.ts";
import type {FamilyMonitor} from "./family-monitor.ts";
import {FAMILIES} from "./registry.ts";
import {INSTRUMENTS,type Instrument} from "./types.ts";

type Agenda=Pick<DailyRuleBoard,"edition"|"groups"|"target"|"comparisons"|"asOf">;
type Group=DailyRuleBoard["groups"][number];
type Check=Group["checks"][number];
type Gate=Check["gate"];
const phases=[["train","Training",300],["validation","Validation",100],["test","Test",100]] as const;
const freshGates=new Set<Gate>(["registered","needs_witness","witnessed","settling","admitted"]);
const enrolled=new Set<Gate>(["witnessed","settling","admitted"]);
const rank:Gate[]=["unverified","unregistered","closed","retired","missed","missing","review","calendar",
  "predates","registered","needs_witness","settling","witnessed","admitted","ready","approved","voting"];

const action:Record<Gate,string>={
  unverified:"Check original records",unregistered:"Confirm registration",missing:"Need a source",
  review:"Check dated inputs",calendar:"Waiting for date",predates:"Need a new observation",
  registered:"Verify on opening day",needs_witness:"Verify before open",missed:"Opening missed",
  witnessed:"Waiting for outcome",settling:"Settlement in progress",admitted:"Outcome admitted",
  closed:"Test did not pass",retired:"Rule retired",ready:"Test passed",
  approved:"Approved · awaiting data",voting:"Voting",
};
const text=(v:string)=>v.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  .replaceAll('"',"&quot;").replaceAll("'","&#39;");

function nextStep(group:Group) {
  const checks=group.checks;
  const selected=rank.find(gate=>checks.some(c=>c.gate===gate));
  if(!selected)throw Error("Empty daily comparison");
  if(selected==="unverified")return action.unverified;
  if(group.ready)return "Ready for review";
  const affected=checks.filter(c=>c.gate===selected);
  return action[selected]+(affected.length===checks.length?"":" · "+affected.map(c=>c.instrument).join(", "));
}

// The market comparison needs all four funds. Summing their counts would
// turn a single trading morning into four days of progress.
export function leastAdvanced(checks:readonly Check[]){
  if(!checks.length)throw Error("Expected a daily comparison");
  const entries=checks.map(c=>{
    const a=phases.map(([key])=>c[key]);
    if(a.some(n=>n===null))return null;
    const values=a as number[];
    if(values.some((n,i)=>!Number.isInteger(n) || n<0 || n>phases[i][2] ||
        (i>0 && n>0 && values[i-1]!==phases[i-1][2])))throw Error("Out-of-order phase count");
    return {instrument:c.instrument,total:values.reduce((s,n)=>s+n,0),values};
  });
  if(entries.some(e=>e===null))return null;
  const sorted=entries.filter(e=>e!==null).sort((a,b)=>a.total-b.total);
  const first=sorted[0];
  const lag=sorted.filter(e=>e.total===first.total).map(e=>e.instrument);
  const i=phases.findIndex(([, ,n],index)=>first.values[index]<n);
  return {total:first.total,values:first.values,lag:lag.length===checks.length?[]:lag,
    phase:i===-1?"Complete":phases[i][1],remaining:i===-1?0:phases[i][2]-first.values[i]};
}

export function scopeProgress(monitor:FamilyMonitor,board:Agenda,scope:Instrument){
  if(monitor.edition!==board.edition)throw Error("The opening check and issued votes must match");
  const groups=board.groups.filter(g=>g.scope===scope);
  const rows=FAMILIES.map(({id,label})=>{
    const cells=monitor.rows.filter(r=>r.family===id).flatMap(r=>r.cells.filter(c=>c.instrument===scope));
    const group=groups.filter(g=>g.family===id);
    if(cells.length!==1 || group.length>1)throw Error("Expected one daily family per scope");
    const cell=cells[0],g=group[0];
    const sourceDate=g?.sourceDate??null;
    if(id==="social"){
      if(g || cell.stage!=="current-only")throw Error("Social must stay outside daily trials");
      return {id,label,sourceDate,state:"separate",action:"Current only",provider:"Separate sample",progress:null,target:"social"};
    }
    if(g && (g.checks.length!==g.comparisons.length ||
      g.comparisons.some(f=>g.checks.filter(c=>c.instrument===f).length!==1)))
      throw Error("Incomplete daily comparison set");
    if(cell.stage==="vote"){
      return {id,label,sourceDate,state:"voting",action:"Voting",provider:g?.provider??"Issued rule",
        progress:g?leastAdvanced(g.checks):null,target:g?"qualification-"+id:"family-grid"};
    }
    if(!g)return {id,label,sourceDate,state:"waiting",action:"No daily trial",provider:"No policy",progress:null,target:"family-grid"};
    return {id,label,sourceDate,state:g.ready?"ready":"waiting",action:nextStep(g),
      provider:g.provider,progress:leastAdvanced(g.checks),target:"qualification-"+id};
  });
  const checks=groups.flatMap(g=>g.checks);
  return {scope,rows,policies:groups.length,comparisons:checks.length,
    voting:rows.filter(r=>r.state==="voting").length,
    registered:checks.filter(c=>c.registeredAt).length,matched:checks.filter(c=>c.native===true).length,
    fresh:checks.filter(c=>freshGates.has(c.gate)).length,enrolled:checks.filter(c=>enrolled.has(c.gate)).length,
    admitted:checks.filter(c=>c.gate==="admitted").length,ready:groups.filter(g=>g.ready).length};
}

// Keep four separate clocks for a market rule. Every fund must clear each
// phase, so the last date among those clocks is the calendar constraint.
export function trialTiming(group:Group,calendar:ReturnType<typeof trialCalendar>) {
  if (!group.checks.length || group.ready || group.checks.some(c=>!c.registeredAt ||
      ["unregistered","unverified","retired","closed","approved","voting"].includes(c.gate))) return null;
  const goals = phases.map((_,i)=>phases.slice(0,i+1).reduce((total,[,,size])=>total+size,0));
  const funds=group.checks.map(check=>{
    const progress=leastAdvanced([check]);
    if (!progress) return null;
    const dates=possibleDates(calendar,group.rule,check.registeredAt!);
    const remaining=goals[goals.length-1]-progress.total;
    return {remaining,available:dates.length,
      dates:goals.map(n=>progress.total>=n ? "done" : (dates.at(n-progress.total-1) ?? null))};
  });
  if (funds.some(f=>f===null))return null;
  const clocks=funds.filter(f=>f!==null);
  const limits=goals.map((_,i)=>{
    const endings=clocks.map(f=>f.dates[i]);
    if(endings.includes(null))return null;
    return endings.filter(d=>d!=="done").sort().at(-1)??"done";
  });
  const tightest=clocks.reduce((a,b)=>a.available-a.remaining<=b.available-b.remaining?a:b);
  return {remaining:tightest.remaining, available:tightest.available, limits};
}

function timingLine(group:Group,calendar:ReturnType<typeof trialCalendar>) {
  const plan=trialTiming(group,calendar);
  if (!plan || !plan.remaining)return "";
  const shortfall=plan.remaining-plan.available;
  const dates=plan.limits.map((d,i)=>phases[i][1]+" "+(d??"beyond calendar")).join(" · ");
  return `<details class="vp-dates"><summary>${plan.remaining} dates needed · ${plan.available} possible${
    shortfall>0 ? ` · ${shortfall} short` : ""}</summary><span>${text(dates)}</span></details>`;
}

function panel(view:ReturnType<typeof scopeProgress>,groups:Group[],calendar:ReturnType<typeof trialCalendar>) {
  const {scope,rows,policies,comparisons,registered,matched,fresh,enrolled,admitted,voting}=view;
  const market=scope==="MARKET";
  const steps=[["Registered",registered],["Source matched",matched],["New enough",fresh],
    ["Entered",enrolled],["Admitted",admitted]] as const;
  const summary=steps.map(([label,value])=>`<div><b>${value}<span> / ${comparisons}</span></b>${label}
    <meter max="${comparisons}" value="${value}" aria-label="${label}"></meter></div>`).join("");
  const families=rows.map(({id,label,action,provider,target,progress,state,sourceDate})=>{
    let phasesText=state==="voting"?"In the published score":id==="social"?"Needs a separate review":"Check trial records";
    if(progress){
      phasesText=phases.map(([key,title,max],i)=>`<span class="vp-phase">${title} <b>${progress.values[i]}/${max}</b>
        <meter max="${max}" value="${progress.values[i]}" aria-label="${text(label)} ${key}"></meter></span>`).join("");
      if(progress.lag.length)phasesText+=`<span class="vp-lag">Fewest eligible dates · ${progress.lag.join(", ")}</span>`;
    }
    const group=groups.find(g=>g.scope===scope && g.family===id);
    if(group && state==="waiting" && progress) phasesText+=timingLine(group,calendar);
    return `<li data-vote-family="${id}" class="vp-${state}"><div><a href="#${target}">${text(label)}</a>
      <span>${text(provider)}</span></div><div class="vp-stage">${text(action)}
      ${sourceDate?`<span>Input dated <time datetime="${text(sourceDate)}">${text(sourceDate)}</time></span>`:""}</div>
      <div class="vp-phases">${phasesText}</div></li>`;
  }).join("");
  return `<section aria-labelledby="vp-${scope}-label" class="vp-page" id="vp-${scope}-page">
    <div class="vp-title"><b>${voting} of ${rows.length} voting</b>${policies} rules tracked · ${view.ready} ready for review</div>
    <div class="vp-steps">${summary}</div>
    <p>${market?"Each market rule needs four separate ETF tests. The chart shows the least advanced of the four.":
      "Each rule is tested against "+scope+" alone."} Input dates identify observations. The bars count eligible trading dates since registration. Training comes first, followed by separate validation and test dates.</p>
    <ol>${families}</ol></section>`;
}

export function renderVoteProgress(monitor:FamilyMonitor,board:Agenda){
  const views=INSTRUMENTS.map(scope=>scopeProgress(monitor,board,scope));
  const counts=views.reduce((sum,v)=>sum+v.comparisons,0);
  if(counts!==board.comparisons || views.some(v=>monitor.scopes.find(s=>s.instrument===v.scope)?.voting!==v.voting))
    throw Error("Daily comparison count or issued vote mismatch");
  const calendar=trialCalendar(board.asOf);
  const controls=views.map(({scope})=>`<input id="vp-${scope}" type="radio" name="progress-scope" aria-controls="vp-${scope}-page"${scope==="MARKET"?" checked":""}>
    <label id="vp-${scope}-label" for="vp-${scope}">${scope==="MARKET"?"Market":scope}</label>`).join("");
  return `<section id="vote-progress"><h2>What each family still needs</h2>
    <p>Opening on ${text(board.target??"a date awaiting calendar review")} · ${board.comparisons} comparisons across the market and five funds.
      Top counts track this edition. A date enters training only after a verified outcome.</p>
    <details class="vp-calendar"><summary>Calendar through ${REVIEWED_EXCHANGE_THROUGH} · ${calendar.length} full openings with a full prior session</summary>
      <p>Each estimate assumes every remaining opening allowed by the calendar and registration yields one qualifying result.
      A market rule needs four separate tests. The count shows the tightest of the four, and a phase ends when all four finish.
      Earlier unsettled dates receive no credit in this scenario. A missing release, late issue or failed price check can move the dates later.
      A shortfall means we need more reviewed trading dates or earlier pending results. Passing the tests and human review are separate steps.</p></details>
    <fieldset><legend>Choose the market or a fund</legend>${controls}${views.map(v=>panel(v,board.groups,calendar)).join("")}</fieldset>
    </section>`;
}

export const progressStyles=`
#vote-progress{overflow-wrap:anywhere;scroll-margin-top:20px}
#vote-progress fieldset{padding:0;margin:0;min-width:0;border:none;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px}
#vote-progress legend{position:absolute;clip-path:inset(50%);height:1px;width:1px;overflow:hidden}
#vote-progress input{position:absolute;opacity:0;inline-size:1px;block-size:1px;margin:0}
#vote-progress label{color:#bdd0ce;cursor:pointer;text-align:center;background:#182325;padding:12px 4px;font-weight:550;border-radius:5px}
#vote-progress input:checked+label{background:#a2d5bb;color:#101b1a}
#vote-progress input:focus-visible+label{outline:2px solid #c9e6ff;outline-offset:2px}
.vp-page{display:none;grid-column:1/-1;min-width:0}
${INSTRUMENTS.map(scope=>"#vp-"+scope+":checked~#vp-"+scope+"-page").join(",")}{display:block}
.vp-title{display:flex;flex-wrap:wrap;align-items:center;gap:4px 18px;justify-content:space-between;color:#bdcdcc;margin:18px 0 12px}
.vp-title b{font-size:22px;letter-spacing:-.04em}
.vp-steps{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;color:#c2cecc;font-size:13px}
.vp-steps div{padding:12px;background:#141d20}
.vp-steps b{display:block;font-size:20px}.vp-steps span{font-size:14px;font-weight:400;color:#aabcb9}
#vote-progress meter{display:block;appearance:none;background:#304143;border:0;height:6px;border-radius:3px;width:100%;margin-top:8px}
#vote-progress meter::-webkit-meter-bar{background:#304143;border:0;height:6px}
#vote-progress meter::-webkit-meter-optimum-value{background:#9ed8bd;border-radius:3px}
#vote-progress meter::-moz-meter-bar{background:#9ed8bd}
.vp-page ol{padding:0;margin:0;border-top:1px solid #3c4a4c}
.vp-page li{list-style:none;display:grid;gap:12px;grid-template-columns:minmax(0,1fr) minmax(0,.97fr) minmax(0,1.8fr);align-items:center;
  border-bottom:1px solid #2b3a3f;padding:14px 0}
.vp-page li a{font-weight:580;color:#f0f3ed}
.vp-page li span:not(.vp-phase){display:block;font-size:13px;line-height:1.4;margin-top:4px;color:#b7c7c5}
.vp-stage{font-weight:550;font-size:14px;color:#edc89f}
.vp-ready .vp-stage,.vp-voting .vp-stage{color:#a2d5bb}.vp-separate .vp-stage{color:#bdcfeb}
.vp-phases{font-size:13px;color:#bfcfce;display:flex;flex-wrap:wrap;gap:6px 15px}
.vp-calendar{margin:14px 0 20px;color:#d8e4df}
.vp-dates{flex-basis:100%;line-height:1.55}
.vp-dates summary,.vp-calendar summary{cursor:pointer;font-weight:550;padding:6px 0;color:#ace5cc}
.vp-phase{flex:1 0 0;display:block}.vp-phase b{white-space:nowrap}.vp-lag{flex-basis:100%}
@media(max-width:820px){
.vp-page li{grid-template-columns:1fr 1fr;gap:8px 16px}.vp-stage{text-align:right}.vp-phases{grid-column:1/-1;gap:7px}
.vp-phase b{display:block}.vp-page li a{font-size:14px}
}
@media(max-width:600px){
#vote-progress fieldset{grid-template-columns:repeat(3,minmax(0,1fr))}
.vp-title{font-size:13px;align-items:flex-start}
.vp-steps{grid-template-columns:repeat(6,minmax(0,1fr))}.vp-steps div{grid-column:span 2;padding:8px;font-size:12px}
.vp-steps div:nth-child(n+4){grid-column:span 3}.vp-stage{font-size:13px}
.vp-phase{font-size:12px}
}`;
