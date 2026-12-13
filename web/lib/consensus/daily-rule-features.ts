import {effectiveStatus,calculateConsensus as balance,signalScore} from "./engines/v2.ts";
import {twInstitutionInput,twEquityId,twBondId} from "./tw-institution-point.ts";
import {creationWindow,dailyRuleWindow,isWeeklyOpening,nextRuleTarget} from "./daily-rule-window.ts";
export {dailyRuleWindow,nextRuleTarget} from "./daily-rule-window.ts";
import {dailyRules,equities,ruleFunds,type DailyRule} from "./daily-rule-protocol.ts";
import {optionDailyInput} from "./daily-option-point.ts";
import {editorialDailyInput} from "./daily-editorial-point.ts";
import {crowdDailyInput} from "./daily-crowd-point.ts";
import {dailyBondInput,bondFxAnchor} from "./daily-bond-point.ts";
import {foreignDurationInput} from "./foreign-duration-point.ts";
import {iwmStatementInput} from "./iwm-statement-point.ts";
import {repoUseInput} from "./repo-use.ts";
import {validTaiwanTurn} from "./taiwan-month-turn.ts";
import {savingsInput} from "./treasury-savings-point.ts";
import {listedIncomeInput} from "./listed-income-point.ts";
import {newYorkDate} from "./time.ts";
import type {Instrument,Signal,Snapshot} from "./types.ts";

const day=86400000;
const sign=(n:number):1|-1|0=>n>0?1:n<0?-1:0;
const instant=(s:string)=>Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s;
const hash=(s:unknown)=>typeof s==="string" && /^[0-9a-f]{64}$/.test(s) && !/^0+$/.test(s);
export const equityBreadth = {
  "market-turnover":"daily-option-equity-breadth",
  "market-tone":"daily-news-equity-breadth",
  "market-creation":"daily-creations-equity-breadth",
} as const;
export const growthRevisionId="daily-tlt-corporate-revisions";
export const isDailyBreadth=(s:Signal)=>s.id===growthRevisionId || s.id===bondFxAnchor || Object.values(equityBreadth).some(id=>id===s.id);

export type DailyPoint={
  rule:DailyRule;scope:Instrument;sourceDate:string;target:string;observedThrough:string;
  anchor:string;inputs:string[];control:number;candidate:-1|0|1;
};

function verifiedAt(row:Signal,cutoff:string,at:string) {
  const source=row.source;
  return row.collectionNote===undefined && row.failureKind===undefined &&
    effectiveStatus(row,cutoff)==="available" && effectiveStatus(row,at)==="available" &&
    hash(source.sha256) && instant(source.retrievedAt) && source.retrievedAt<=cutoff &&
    [source.releasedAt,source.approvedAt,source.vintageAt].every(s=>s==null || (instant(s) && s<=cutoff));
}

/** Use only the actual signed input for the exact authorized scope. The
 * comparison panel, a historical fit and the private study ledger have no
 * part in this transform. No fallback source or rounded price is accepted. */
export function dailyPoint(snapshot:Snapshot,rule:DailyRule,scope:Instrument,target:string):DailyPoint|null {
  // Always calculate the contrast from the four member rows, even when
  // the publisher included an independently reproducible breadth row.
  if(snapshot.signals.some(isDailyBreadth))
    snapshot={...snapshot,signals:snapshot.signals.filter(s=>!isDailyBreadth(s))};
  const spec=dailyRules[rule];
  if(snapshot.schemaVersion!==1 || snapshot.origin!=="prospective" || !spec || !instant(snapshot.cutoff) || !instant(snapshot.issuedAt) ||
     snapshot.cutoff>snapshot.issuedAt || nextRuleTarget(snapshot.issuedAt)!==target ||
     (scope==="MARKET"?spec.scope!=="market":spec.scope==="market" || !ruleFunds(rule).includes(scope)))return null;
  const window=dailyRuleWindow(target);
  if(!window || window.prior.closeAt>snapshot.cutoff || window.target.openAt<=snapshot.issuedAt)return null;
  const prior=window.prior.session;
  const asOf=new Date(Date.parse(window.target.openAt)-1).toISOString();
  const index=new Map(snapshot.signals.map(s=>[s.id,s]));
  if(index.size!==snapshot.signals.length)return null;

  // V2 is the same predeclared control throughout this trial. Do not start
  // using another new contributor as the comparator after a later release.
  const base=balance(snapshot.signals,scope,"daily",snapshot.cutoff);
  if(base.score===null || !Number.isFinite(base.score) ||
     !base.families.some(f=>f.id===spec.family && f.score===null) ||
     snapshot.signals.some(s=>signalScore(s,scope,"daily")!==null &&
       effectiveStatus(s,snapshot.cutoff)==="available" &&
       (!hash(s.source.sha256) || /^(?:fred|alfred)\.stlouisfed\.org$/.test(new URL(s.source.url).hostname))))return null;
  const control=base.score;
  const family=spec.family;
  if(rule==="bond-repo-use"){
    const part=repoUseInput(snapshot,prior,window.target.openAt);
    return part?{rule,scope,target,control,...part}:null;
  }
  if(rule==="bond-currency"){
    const part=dailyBondInput(dailyRules[rule].family,snapshot,prior,window.target.openAt);
    if(!part || !part.inputs.length || part.inputs.some(id=>!hash(index.get(id)?.source.sha256)) ||
       !instant(part.observedThrough) || part.observedThrough>snapshot.cutoff)return null;
    return {rule,scope,target,control,...part};
  }
  if(rule==="bond-duration"){
    const part=foreignDurationInput(snapshot,prior,window.target.openAt);
    return part?{rule,scope,target,control,...part}:null;
  }
  if(rule==="iwm-statements"){
    const part=iwmStatementInput(snapshot,prior,window.target.openAt);
    return part?{rule,scope,target,control,...part}:null;
  }
  if (rule==="market-targets" || rule==="bond-growth-revisions") {
    const s=index.get("issuer-price-target-breadth"), source=s?.source;
    if (!s || !source || !verifiedAt(s,snapshot.cutoff,asOf) || s.family!=="analysts" ||
        s.instruments.join()!=="MARKET,SPY,QQQ" || s.scores.daily!==null ||
        source.name!=="SentiSense · Analyst Ratings" || source.url!=="https://sentisense.ai/docs/api/analyst-ratings/" ||
        !source.observedAt || !instant(source.observedAt) || newYorkDate(source.observedAt)!==prior ||
        source.observedAt>source.retrievedAt || newYorkDate(source.retrievedAt)<=prior ||
        s.metrics.length!==4 || !s.metrics.every((m,i)=>m.date===prior && m.unit==="companies" &&
          m.label===["Higher targets","Lower targets","Unchanged targets","Changed analyst count"][i] &&
          Number.isSafeInteger(m.value) && m.value>=0)) return null;
    const [up,down,flat,skip]=s.metrics.map(m=>m.value), n=up+down+flat;
    if(n<3 || n+skip!==5 || s.series.length!==1 || s.series[0].date!==prior ||
       s.series[0].value!==Math.round(100*(up-down)/n))return null;
    const bond=rule==="bond-growth-revisions";
    return {rule,scope,target,sourceDate:prior,observedThrough:source.retrievedAt,anchor:bond?growthRevisionId:s.id,
      inputs:[s.id],control,candidate:sign(bond?down-up:up-down)};
  }
  if (family==="options" || family==="analysts" || family==="news" || family==="retail" ||
      family==="events" || family==="earnings") {
    const part = family==="retail" ? savingsInput(snapshot,scope,prior,window.target.openAt) :
      family==="options" ? optionDailyInput(snapshot,scope,prior,window.target.openAt) :
      family==="analysts" || family==="news" ? editorialDailyInput(family,snapshot,scope,prior,window.target.openAt) :
      family==="earnings" ? listedIncomeInput(snapshot,scope,prior,window.target.openAt) :
      crowdDailyInput(family,snapshot,scope,prior,window.target.openAt);
    if (!part || !part.inputs.length || part.inputs.some(id=>!hash(index.get(id)?.source.sha256)) ||
        !instant(part.observedThrough) || part.observedThrough>snapshot.cutoff) return null;
    return {rule,scope,target,control,...part};
  }
  const exact=(id:string,instrument:Instrument,date=prior)=>{
    const s=index.get(id);
    if(!s || s.instruments.length!==1 || s.instruments[0]!==instrument || s.family!==spec.family ||
       s.scores.daily!==null || !verifiedAt(s,snapshot.cutoff,asOf) ||
       s.source.retrievedAt<window.prior.closeAt || s.series.length!==1 ||
       !s.metrics.length || s.series[0].date!==date || s.series[0].value!==s.metrics[0].value ||
       !s.metrics.every(m=>m.date===date && Number.isFinite(m.value)))return null;
    return s;
  };
  if(spec.family==="institutions") {
    if(!isWeeklyOpening(prior,target)) {
      const part=twInstitutionInput(snapshot,scope,window.target.openAt);
      return part?{rule,scope,target,control,...part}:null;
    }
    const codes={SPY:"13874A",QQQ:"209742",IWM:"239742",DIA:"124603",TLT:"020601"} as const;
    const funds=scope==="MARKET"?equities:[scope];
    const changes:number[]=[],rows:Signal[]=[];
    for(const fund of funds) {
      const row=index.get("cftc-"+codes[fund]+"-asset");
      if(!row || row.family!=="institutions" || !row.instruments.includes(scope) || row.scores.daily!==null ||
         row.instruments.join()!==(fund==="TLT"?"TLT":"MARKET,"+fund) ||
         !verifiedAt(row,snapshot.cutoff,asOf) || row.source.name!=="CFTC · TFF futures only" ||
         !row.source.releasedAt || row.source.releasedAt<=window.prior.openAt || row.source.releasedAt>row.source.retrievedAt ||
         row.source.vintageAt!==row.source.releasedAt)return null;
      const now=row.series.at(-1),before=row.series.at(-2);
      if(!now || !before || !Number.isFinite(now.value-before.value) || now.date!==row.source.observedAt ||
         Date.parse(now.date)-Date.parse(before.date)!==7*day || (rows.length &&
        (rows[0].source.sha256!==row.source.sha256 || rows[0].source.observedAt!==row.source.observedAt ||
         rows[0].source.retrievedAt!==row.source.retrievedAt)))return null;
      changes.push(sign(now.value-before.value));
      rows.push(row);
    }
    return {rule,scope,target,sourceDate:rows[0].source.observedAt!,observedThrough:rows[0].source.retrievedAt,
      anchor:rows[0].id,inputs:rows.map(s=>s.id),control,candidate:sign(changes.reduce((n,v)=>n+v,0))};
  }
  if(spec.family==="international") {
    const row=index.get("twse-taiex-return");
    const a=row?.series.at(-2),b=row?.series.at(-1);
    if(!row || !a || !b || row.family!=="international" || row.scores.daily!==null || !row.instruments.includes(scope) ||
       !verifiedAt(row,snapshot.cutoff,asOf) || b.date!==target || row.source.observedAt!==target ||
       a.date>=target || a.value<=0 || b.value<=0 ||
       (row.twseMonthStart!==undefined ? !validTaiwanTurn(row) : a.date.slice(0,7)!==target.slice(0,7)) ||
       !Number.isFinite(b.value/a.value) || row.source.releasedAt!==null ||
       row.source.retrievedAt<target+"T05:30:00.000Z" || row.metrics.at(-1)?.value!==(b.value/a.value-1)*100)return null;
    return {rule,scope,target,sourceDate:target,observedThrough:row.source.retrievedAt,
      anchor:row.id,inputs:[row.id],control,candidate:sign(b.value-a.value)};
  }
  if(spec.family==="capital"){
    const rows:Signal[]=[];
    const inputs:string[]=[];
    const clocks:string[]=[];
    const span=creationWindow(prior);
    if(!span)return null;
    const sourceDate=span.observation.session,navDate=span.nav.session;
    let netSigns=0;
    for(const fund of scope==="MARKET"?equities:[scope]){
      const s=exact("etfiq-flow-"+fund,fund,sourceDate);
      const peers=s?.etfFlowPeers;
      if(!s || !peers || s.source.url!=="https://etfiq.com/data/flows/daily/latest.json" ||
         s.source.name!=="ETFIQ · computed daily fund flows" || s.source.observedAt!==sourceDate ||
         s.metrics[0].label!=="Net creations / redemptions" || s.metrics[0].unit!=="USD" ||
         !hash(peers.seal) || !hash(peers.historySha256) || peers.navDate!==navDate ||
         !instant(peers.observedThrough) || peers.observedThrough<window.prior.closeAt ||
         peers.observedThrough>snapshot.cutoff || (rows[0] && (rows[0].source.sha256!==s.source.sha256 ||
         rows[0].source.retrievedAt!==s.source.retrievedAt)))return null;
      netSigns+=sign(s.metrics[0].value);
      inputs.push(s.id);
      rows.push(s);
      clocks.push(peers.observedThrough,s.source.retrievedAt);
    }
    return {rule,scope,sourceDate,target,anchor:scope==="MARKET"?equityBreadth["market-creation"]:inputs[0],
      inputs,observedThrough:clocks.sort().at(-1)!,candidate:sign(netSigns),control};
  }

  if(spec.family!=="technicals" && spec.family!=="premarket") return null;
  const early=spec.family==="premarket";
  const prefix=early?"mh-session-premarket-":"mh-session-regular-";
  const anchor=prefix+scope;
  const expected=early?new Date(Date.parse(window.prior.openAt)-1).toISOString():window.prior.closeAt;
  const sessionRow=(fund:Instrument)=>{
    const s=exact(prefix+fund,fund);
    return s && s.source.observedAt===expected && s.source.url==="https://getmarkethistory.com/docs/bars/"?s:null;
  };
  const rows:Signal[]=[];
  const signs:number[]=[];
  const funds=scope==="MARKET"?equities:[scope];
  for(const fund of funds) {
    const s=sessionRow(fund);
    if(!s)return null;
    const [m,first,last,count]=s.metrics;
    if(early?(s.metrics.length!==4 || m.label!=="Premarket change" || m.unit!=="%" ||
        Number(m.value.toFixed(1))!==m.value || m.value<=-100 ||
        first.label!=="First recorded minute" || last.label!=="Last recorded minute" || count.label!=="Recorded minutes" ||
        first.unit!=="minutes after midnight ET" || last.unit!==first.unit || count.unit!=="minutes" ||
        ![first.value,last.value,count.value].every(Number.isSafeInteger) || first.value<240 || last.value>569 ||
        count.value<2 || count.value>last.value-first.value+1):
      (s.metrics.length!==1 || m.label!=="Regular-session direction" || m.unit!=="direction" || ![-1,0,1].includes(m.value))) return null;
    rows.push(s);
    signs.push(sign(m.value));
  }
  if(scope==="MARKET"){
    const summary=sessionRow(scope);
    if(!summary || summary.metrics.length!==3 || [1,-1,0].some((v,i)=>
       summary.metrics[i].label!==["Advancing","Declining","Flat"][i] ||
       summary.metrics[i].value!==signs.filter(n=>n===v).length))return null;
    rows.unshift(summary);
  }
  return {rule,scope,sourceDate:prior,target,anchor,inputs:rows.map(s=>s.id),
    observedThrough:rows.map(s=>s.source.retrievedAt).sort().at(-1)!,control,
    candidate:sign(signs.reduce((n,v)=>n+v,0))};
}

export function dailyReleaseAfter(snapshot:Snapshot,p:DailyPoint,registration:string) {
  if(!Number.isFinite(Date.parse(registration)) || new Date(registration).toISOString()!==registration ||
     registration>=p.observedThrough || registration>=snapshot.issuedAt)return false;
  if(p.anchor===twEquityId || p.anchor===twBondId)
    return registration<p.sourceDate+"T00:00:00.000Z";
  if(p.rule==="iwm-statements" || p.rule==="bond-duration")return registration<p.sourceDate+"T00:00:00.000Z";
  switch(dailyRules[p.rule].family){
    case "institutions": return p.inputs.every(id=>{
      const release=snapshot.signals.find(s=>s.id===id)?.source.releasedAt;
      return !!release && registration<release;
    });
    case "international":return registration<p.sourceDate+"T01:00:00.000Z";
    default:return registration<p.sourceDate+"T00:00:00.000Z";
  }
}
