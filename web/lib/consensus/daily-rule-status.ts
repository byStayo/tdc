import {twEquityId,twBondId} from "./tw-institution-point.ts";
import {creationWindow,isWeeklyOpening} from "./daily-rule-window.ts";
import {asIssuedConsensus} from "./as-issued.ts";
import {dailyRuleBook} from "./daily-rule-book.ts";
import {dailyPoint,dailyRuleWindow,nextRuleTarget} from "./daily-rule-features.ts";
import {dailyRuleIds,dailyRules,equities,ruleFunds,type DailyRule} from "./daily-rule-protocol.ts";
import {validateEtfEvidence} from "./etf-evidence.ts";
import {FX_CURRENCIES} from "./ecb-fixes.ts";
import {savingsDates,savingsId} from "./treasury-savings-point.ts";
import type {Instrument,Snapshot} from "./types.ts";

type Gap="calendar"|"missing"|"review"|"retired";
type PublicState=Gap|"dated"|"voting";
type PublicCheck={
  rule:DailyRule;family:(typeof dailyRules)[DailyRule]["family"];scope:Instrument;
  provider:string;method:string;target:string|null;sourceDate:string|null;
  state:PublicState;reason:string;comparisons:readonly Instrument[];
};
const contracts={SPY:"13874A",QQQ:"209742",IWM:"239742",DIA:"124603",TLT:"020601"} as const;

// Only public evidence. A successful date check says nothing about private
// source verification, registration, test enrollment or forecast accuracy.
type SourceDetail={absent:string[];overlap:boolean};
function diagnose(snapshot:Snapshot,rule:DailyRule,scope:Instrument,target:string|null,detail?:SourceDetail){
  const issue=(state:Gap,reason:string,sourceDate:string|null=null)=>({state,reason,sourceDate});
  const w=target && dailyRuleWindow(target);
  if(!target || !w)return issue("calendar","Both this session and the previous session must be full trading days on the reviewed calendar.");
  const prior=w.prior.session;
  if(w.prior.closeAt>snapshot.cutoff)return issue("calendar","Wait for the regular close on "+prior+".");
  const index=new Map(snapshot.signals.map(s=>[s.id,s]));
  const funds=scope==="MARKET"?equities:[scope];
  const ids=(prefix:string,lower=false)=>funds.map(f=>prefix+(lower?f.toLowerCase():f));
  function check(names:string[],need:string,expected?:string,field:"observation"|"metric"|"release"="observation"){
    const absent=names.filter(id=>index.get(id)?.status!=="available");
    if(detail)detail.absent=absent;
    if(absent.length)return issue("missing",need+" "+absent.length+" of "+names.length+" required readings unavailable.");
    if(names.some(id=>index.get(id)?.collectionNote!==undefined || index.get(id)?.failureKind!==undefined))
      return issue("review",need+" Recheck the original feed. A retained observation cannot be enrolled.");
    const dates=names.map(id=>{
      const s=index.get(id)!;
      if(field==="metric")return s.metrics[0]?.date;
      if(field==="release")return s.source.releasedAt?.slice(0,10);
      return s.source.observedAt?.slice(0,10);
    });
    const found=dates.filter((v):v is string=>!!v).sort();
    const latest=found.at(-1)??null;
    if(expected && dates.some(d=>d!==expected)){
      const different=found.find(d=>d!==expected);
      return issue("calendar",need+" Need "+expected+"."+(different?" The issue includes "+different+".":""),latest);
    }
    return issue("review",need+" Check timing, coverage and the comparison inputs.",latest);
  }
  switch(rule){
    case "fund-session":case "market-session":
      return check(ids("mh-session-regular-"),"Match each regular open and close.",prior,"metric");
    case "fund-premarket":case "market-premarket":
      return check(ids("mh-session-premarket-"),"Verify first and last trades and every inactive minute.",prior,"metric");
    case "fund-taiwan":case "market-taiwan":
      return check(["twse-taiex-return"],"Wait for a completed Taiwan session on the U.S. forecast date.",target);
    case "fund-creation":case "market-creation":{
      const span=creationWindow(prior);
      if(!span)return issue("calendar","The count date two sessions before the forecast must be a full session with a preceding NAV.");
      return check(ids("etfiq-flow-"),"Match the count two sessions before the forecast to the preceding NAV and each fund history.",span.observation.session);
    }
    case "fund-turnover":case "market-turnover":
      return check(ids("etf-option-profile-",true),"Compare options volume with open interest on the same date.",prior);
    case "fund-tone":case "market-tone":
      return check(ids("etf-news-tone-",true),"Verify the five-session news window and publisher counts.",prior,"metric");
    case "fund-ratings":{
      const names=equities.map(f=>"etf-analyst-range-"+f.toLowerCase());
      const problem=check(names,"Compare four analyst ratings from the forecast morning.",target,"metric");
      if(problem.state!=="review" || problem.sourceDate!==target) return problem;
      const selected=index.get("etf-analyst-range-"+scope.toLowerCase());
      if(selected?.series[0]?.value!==0)return problem;
      // Establish the actual four-fund comparison, including its timing,
      // before reporting a tie. The rule itself still abstains.
      try{
        validateEtfEvidence(snapshot.signals.filter(s=>names.includes(s.id)),snapshot.cutoff);
      }catch{return problem;}
      if(detail)detail.overlap=true;
      return issue("review",scope+" and its peers have overlapping or touching rating ranges. The comparison has no direction.",target);
    }
    case "market-targets":
      return check(["issuer-price-target-breadth"],"Compare five companies with stable analyst counts.",prior,"metric");
    case "fund-fed":case "market-fed":
      return check(["pmp-fed-decision","fomc-calendar"],"Match both quote dates to the next Fed decision.");
    case "fund-managers":case "bond-managers":case "market-managers":{
      if(!isWeeklyOpening(prior,target))return check([scope==="TLT"?twBondId:twEquityId],
        "Require the completed Taiwan institutional file for the forecast date after 6 p.m. in Taipei.",target);
      const names=funds.map(f=>"cftc-"+contracts[f]+"-asset");
      const reasons=check(names,"Use the first opening after a new CFTC release.",undefined,"release");
      return reasons.state==="review" && names.some(id=>(index.get(id)?.source.releasedAt??"")<=w.prior.openAt)
        ?issue("calendar","Wait for a new CFTC report. The previous release has already passed its first opening.",reasons.sourceDate):reasons;
    }
    case "fund-savings":case "market-savings":case "bond-savings":{
      const days=savingsDates(prior);
      if(!days)return issue("calendar","The previous trading session must also be a Treasury business day.");
      return check([savingsId],"Verify six savings purchase figures against the published Treasury statements.",days[5]);
    }
    case "bond-repo-use":
      return check(["fred-RRPONTSYD","nyfed-overnight-use-per-counterparty"],"Match two overnight operations and their accepted counterparties.",prior);
    case "bond-growth-revisions":
      return check(["issuer-price-target-breadth"],"Compare dated target revisions for the same five companies.",prior,"metric");
    case "bond-duration":
      return check(["bundesbank-long-government-yields"],"Match both German long yields to two full U.S. dates.",prior);
    case "bond-currency":
      return check(["tlt-nasdaq-closing-auctions",...FX_CURRENCIES.map(c=>"fx-"+c)],
        "Match seven exchange rates to the prior Nasdaq close.",prior);
    case "iwm-statements":
      return check(["sec-iwm-statutory-income"],"Require three matched IWM companies with new filings and comparable quarterly or annual results.",prior);
    case "fund-statements":case "market-statements":case "bond-statements":
      return check(["sec-listed-income-breadth"],"Check the SEC daily index for three companies with comparable net income.",prior);
  }
}

/** Resolve the exact missing inputs without changing the public roadmap shape.
 * Never infer an outage or analyst abstention by parsing a display string. */
export function inspectionDetail(snapshot:Snapshot,source:Pick<PublicCheck,"rule"|"scope"|"target"|"state">){
  const detail:SourceDetail={absent:[],overlap:false};
  if(source.state==="missing" || source.state==="review"){
    const issue=diagnose(snapshot,source.rule,source.scope,source.target,detail);
    if(issue.state!==source.state)throw Error("The diagnosed source no longer matches the issue");
  }
  return detail;
}

export function dailyRuleStatus(snapshot:Snapshot):PublicCheck[]{
  const target=nextRuleTarget(snapshot.issuedAt);
  const version=dailyRuleBook.rows.findIndex(d=>d.version===snapshot.engineVersion);
  const decisions=dailyRuleBook.rows.slice(0,version+1);
  const rows:PublicCheck[]=[];
  for(const rule of dailyRuleIds){
    const spec=dailyRules[rule];
    const scopes:readonly Instrument[]=spec.scope==="market"?["MARKET"]:ruleFunds(rule);
    for(const scope of scopes){
      const w=target && dailyRuleWindow(target);
      const provider=spec.family!=="institutions" || !w?spec.provider:isWeeklyOpening(w.prior.session,w.target.session)?
        "CFTC":scope==="TLT"?"Taipei Exchange":"TAIFEX";
      const info={rule,family:spec.family,scope,provider,method:spec.input,target,
        comparisons:scope==="MARKET"?equities:[scope]};
      const decision=decisions.filter(d=>d.rule===rule && d.scope===scope).at(-1);
      const point=target?dailyPoint(snapshot,rule,scope,target):null;
      const reading=asIssuedConsensus(snapshot,scope,"daily").families.find(f=>f.id===spec.family);
      if(decision?.action==="retire"){
        rows.push({...info,state:"retired",sourceDate:null,reason:"This test has closed. It cannot supply another vote."});
      }else if(decision && reading && reading.score!==null){
        if(!point || point.candidate!==reading.score)throw Error("Authorized contribution differs from its issued input");
        rows.push({...info,state:"voting",sourceDate:point.sourceDate,reason:"This rule contributed to the saved daily score."});
      }else if(point){
        rows.push({...info,state:"dated",sourceDate:point.sourceDate,
          reason:decision?"Wait for the first new observation after approval.":
            scope==="MARKET"?"Test the same reading against each equity ETF independently.":"Test this reading against the next eligible "+scope+" session."});
      }else{
        rows.push({...info,...diagnose(snapshot,rule,scope,target)});
      }
    }
  }
  if(new Set(rows.map(r=>r.family+"/"+r.scope)).size!==rows.length)
    throw Error("Ambiguous family test scope");
  return rows;
}
