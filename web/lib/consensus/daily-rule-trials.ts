import {AsyncLocalStorage} from "node:async_hooks";
import {readFile} from "node:fs/promises";
import {isDeepStrictEqual} from "node:util";
import {verifyRepoUseOriginal} from "./repo-use-source.ts";
import {verifySavingsOriginals} from "./treasury-savings-source.ts";
import {savingsDates} from "./treasury-savings-point.ts";
import {verifyListedIncomeOriginals} from "./listed-income-source.ts";
import {verifyIwmStatements} from "./iwm-statement-source.ts";
import {verifyBondInput} from "./daily-bond-original.ts";
import {verifyOptionDailyInput} from "./daily-option-original.ts";
import {verifyEditorialDailyInput} from "./daily-editorial-original.ts";
import {verifyCrowdDailyInput} from "./daily-crowd-original.ts";
import {verifyIssuerAnalystOriginals} from "./issuer-analyst-source.ts";
import {join} from "node:path";
import {digest,validateSnapshot} from "./history.ts";
import {extractCftcChange,verifyCftcOriginal} from "./cftc-originals.ts";
import {extractTaiwanReturn,verifyTaiwanOriginal} from "./taiwan-originals.ts";
import {replayFlowPeers} from "./etf-flow-peers.ts";
import {sessionSignals} from "./session-signals.ts";
import {FIRST_RATE_SOURCE} from "./firstrate.ts";
import {KIBOT_SUBSCRIBER_EOD_SOURCE} from "./kibot-eod-disclosure.ts";
import {MARKET_HISTORY_SOURCE} from "./market-history-settlement.ts";
import {MARKETPARQUET_SOURCE} from "./marketparquet.ts";
import {verifyPreopenWithMorningConfirmation} from "./preopen-receipt.ts";
import {createSecondaryStudy,type StudyPoint} from "./secondary-study.ts";
import {dailyRules,dailyRuleIds,dailyTrialPolicy,ruleFunds,ruleInstrument,dailyRuleHashes,
  equities,type DailyRule,type RuleFund} from "./daily-rule-protocol.ts";
import {assertMethod} from "./daily-rule-method.ts";
import {twEquityId,twBondId} from "./tw-institution-point.ts";
import {creationWindow,isWeeklyOpening} from "./daily-rule-window.ts";
import {dailyPoint,dailyReleaseAfter,dailyRuleWindow,type DailyPoint} from "./daily-rule-features.ts";
import {newYorkDate} from "./time.ts";
import type {HistoryEntry,Snapshot} from "./types.ts";

const earliest="2026-12-13T11:15:00.000Z";
const rootPath=".consensus/private-daily-rule-trials/v1";
// A Tuesday's Taiwan trades and the CFTC positions measured that Tuesday
// are different releases. A correction from one publisher is still the
// same event. Derive the expected source from the calendar during replay.
function eventPrefix(rule:DailyRule,scope:DailyPoint["scope"],weekly:boolean) {
  const prefix=rule+":"+scope+":";
  if(dailyRules[rule].family!=="institutions")return prefix;
  return prefix+(weekly?"cftc:":scope==="TLT"?"tpex:":"taifex:");
}
export function dailyEventId(point:Pick<DailyPoint,"rule"|"scope"|"sourceDate"|"target"|"anchor">) {
  const w=dailyRuleWindow(point.target);
  if(!w)throw Error("Invalid release calendar");
  const weekly=isWeeklyOpening(w.prior.session,point.target);
  if(dailyRules[point.rule].family==="institutions" &&
     (weekly ? !/^cftc-\w{6}-asset$/.test(point.anchor) :
       point.anchor!==(point.scope==="TLT"?twBondId:twEquityId)))
    throw Error("Unexpected positioning source for this opening");
  return eventPrefix(point.rule,point.scope,weekly)+point.sourceDate;
}

type Witness = {snapshot:Snapshot;recordedAt:string;seal:string};
type Batch = {
  witnesses: Map<string,Promise<Witness>>;
  confirmed: Map<string,Promise<{observedAt:string;last:HistoryEntry}>>;
  sessions: Map<string,ReturnType<typeof sessionSignals>>;
  packets: Map<string,Promise<void>>;
};
// Reuse one verified edition and its identical native packets only within
// this locked enrollment or first-settlement transaction. No process cache.
const batches = new AsyncLocalStorage<Batch>();
export function withDailyRuleBatch<T>(check:()=>Promise<T>):Promise<T> {
  if(batches.getStore())return check();
  return batches.run({witnesses:new Map(),confirmed:new Map(),sessions:new Map(),packets:new Map()},check);
}
function once<T>(map:Map<string,Promise<T>>|undefined,key:string,load:()=>Promise<T>) {
  if(!map)return load();
  const found=map.get(key);
  if(found)return found;
  const reading=load();
  map.set(key,reading);
  return reading;
}

// Public direction and private source verification are different operations.
// A correct-looking public value can never substitute for a verified original.
export async function verifyDailyPoint(root:string,snapshot:Snapshot,p:DailyPoint) {
  const published=dailyPoint(snapshot,p.rule,p.scope,p.target);
  if(!published || digest(p)!==digest(published))throw Error("Different daily rule input");
  const family=dailyRules[p.rule].family;
  if(family==="technicals" || family==="premarket"){
    const originals=await once(batches.getStore()?.sessions,JSON.stringify([root,snapshot.cutoff]),
      ()=>sessionSignals(root,snapshot.cutoff));
    if(p.inputs.some(id=>{
      const expected=originals.find(s=>s.id===id);
      return !expected || !isDeepStrictEqual(expected,snapshot.signals.find(s=>s.id===id));
    }))throw Error("Changed regular or premarket receipt");
    return;
  }
  const signals=snapshot.signals.filter(s=>p.inputs.includes(s.id));
  const verify=(name:string,check:()=>Promise<void>)=>once(batches.getStore()?.packets,
    JSON.stringify([root,snapshot.id,snapshot.cutoff,name,digest(snapshot)]),check);
  if(family==="capital"){
    for (const symbol of p.scope==="MARKET"?equities:[p.scope]) {
      const signal=signals.find(s=>s.id==="etfiq-flow-"+symbol);
      if(!signal)throw Error("Missing ETFIQ fund receipt");
      await verify(signal.id,async()=>{await replayFlowPeers(root,signal,symbol,snapshot.cutoff);});
    }
    return;
  }
  if(p.rule==="bond-repo-use")return verify(p.anchor,()=>verifyRepoUseOriginal(root,signals,snapshot.cutoff));
  if (p.rule==="bond-currency") {
    const bondFamily=dailyRules[p.rule].family;
    return verify(p.anchor,()=>verifyBondInput(root,bondFamily,snapshot));
  }
  if(family==="options")return verify("option-profiles",()=>verifyOptionDailyInput(root,snapshot));
  if(p.rule==="market-targets" || p.rule==="bond-growth-revisions") return verify("issuer-targets",()=>verifyIssuerAnalystOriginals(root,{...snapshot,signals}));
  if(family==="analysts" || family==="news")return verify(p.inputs.slice().sort().join("/"),
    ()=>verifyEditorialDailyInput(root,family,{...snapshot,signals}));
  if(family==="retail")return verify(p.anchor,()=>verifySavingsOriginals(root,signals,snapshot.cutoff));
  if(family==="events")return verify(p.anchor,()=>verifyCrowdDailyInput(root,family,snapshot,p.scope));
  if(p.rule==="bond-duration")return verify(p.anchor,async()=>{
    const {verifyForeignDurationOriginals}=await import("./foreign-duration-source.ts");
    await verifyForeignDurationOriginals(root,signals,snapshot.cutoff);
  });
  if(p.rule==="iwm-statements")return verify(p.anchor,()=>verifyIwmStatements(root,signals,snapshot.cutoff));
  if(family==="earnings")return verify(p.anchor,()=>verifyListedIncomeOriginals(root,signals,snapshot.cutoff));
  if(family==="institutions" && (p.anchor===twEquityId || p.anchor===twBondId))
    return verify(p.anchor,async()=>{
      const {verifyTwInstitutionOriginals}=await import("./tw-institution-source.ts");
      await verifyTwInstitutionOriginals(root,signals,snapshot.cutoff);
    });
  if(family==="institutions" || family==="international"){
    const international=family==="international";
    const proof=international?extractTaiwanReturn(snapshot,p.scope):extractCftcChange(snapshot,p.scope);
    if(proof && proof.direction===p.candidate && proof.through===p.sourceDate && proof.receivedAt===p.observedThrough &&
       await (international?verifyTaiwanOriginal:verifyCftcOriginal)(root,snapshot,p.scope)) return;
  }
  throw Error("Cannot reproduce the daily rule from a permitted original");
}

export const dailySourceSeal=(seal:string,point:DailyPoint)=>
  digest({method:dailyRuleHashes[point.rule],edition:seal,point});

async function points(rule:DailyRule,root:string,session:string,edition:string,only:RuleFund|undefined,
  registeredAt:string,failed?:()=>void):Promise<StudyPoint[]>{
  if(!/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(edition)) throw Error("Invalid trial edition");
  const {snapshot,recordedAt,seal}=await once(batches.getStore()?.witnesses,JSON.stringify([root,session,edition]),async()=>{
    const bytes=await readFile(join(root,"public/consensus",edition+".json"));
    const receipt=await verifyPreopenWithMorningConfirmation(root,session,edition,bytes,new Date().toISOString());
    const saved=JSON.parse(bytes.toString("utf8")) as Snapshot;
    validateSnapshot(saved,"archive");
    if(saved.id!==edition || saved.issuedAt>receipt.observedAt)throw Error("Trial edition mismatch");
    return {snapshot:saved,recordedAt:receipt.observedAt,seal:digest(saved)};
  });
  if(newYorkDate(recordedAt)!==session)return [];
  const result:StudyPoint[]=[];
  const checked=new Map<string,Promise<void>>();
  for(const fund of only?[only]:ruleFunds(rule)){
    const p=dailyPoint(snapshot,rule,ruleInstrument(rule,fund),session);
    if(!p || !dailyReleaseAfter(snapshot,p,registeredAt))continue;
    if(!checked.has(p.scope))checked.set(p.scope,verifyDailyPoint(root,snapshot,p));
    try {await checked.get(p.scope);}
    catch(error){if(!failed || only)throw error;failed();continue;}
    result.push({instrument:fund,eventId:dailyEventId(p),issuedAt:snapshot.issuedAt,observedThrough:p.observedThrough,
      recordedAt,sourceSeal:dailySourceSeal(seal,p),
      control:p.control,candidate:p.candidate});
  }
  return result;
}

// The receipt verifies the archive bytes and its digest in the original
// public index. Compare this against today's header too. Cache tiny proofs
// across the whole review, never the training labels or full snapshots.
async function verifyIssue(root:string,e:{session:string;edition:string;issuedAt:string;capturedAt:string},header:HistoryEntry) {
  const {observedAt,last}=await once(batches.getStore()?.confirmed,JSON.stringify([root,e.session,e.edition]),async()=>{
    const bytes=await readFile(join(root,"public/consensus",e.edition+".json"));
    const receipt=await verifyPreopenWithMorningConfirmation(root,e.session,e.edition,bytes,new Date().toISOString());
    const snapshot=JSON.parse(bytes.toString("utf8")) as Snapshot;
    return {observedAt:receipt.observedAt,last:{id:snapshot.id,issuedAt:snapshot.issuedAt,
      engineVersion:snapshot.engineVersion,sha256:digest(snapshot)}};
  });
  if(e.capturedAt!==observedAt || newYorkDate(observedAt)!==e.session ||
      last.issuedAt!==e.issuedAt || !isDeepStrictEqual(header,last))throw Error("Daily study lost its witnessed archive");
}

function trialFor(rule:DailyRule){
  const policy=dailyTrialPolicy(rule);
  return createSecondaryStudy({
    directory:join(rootPath,rule),earliest,policy,policySha:dailyRuleHashes[rule],
    requireNewRelease:true,disjointTests:true,protectThroughSettlement:true,verifyIssue,
    verifyMethod:()=>assertMethod(policy.implementationSha256),
    granted:(fund,source)=>source===MARKETPARQUET_SOURCE || source===KIBOT_SUBSCRIBER_EOD_SOURCE ||
      (fund==="TLT"?source===MARKET_HISTORY_SOURCE:source===FIRST_RATE_SOURCE),
    readPoints:(...args)=>points(rule,...args),
    validFeature:e=>{
      const w=dailyRuleWindow(e.session);
      if(!w || !ruleFunds(rule).includes(e.fund) || Math.abs(e.control)>1 || ![-1,0,1].includes(e.candidate))return false;
      const prefix=eventPrefix(rule,ruleInstrument(rule,e.fund),isWeeklyOpening(w.prior.session,e.session));
      if(!e.id.startsWith(prefix))return false;
      const sourceDate=e.id.slice(prefix.length);
      const family=dailyRules[rule].family;
      if(family==="institutions"){
        if(!isWeeklyOpening(w.prior.session,e.session))return sourceDate===e.session;
        const age=Date.parse(e.session)-Date.parse(sourceDate);
        return /^\d{4}-\d\d-\d\d$/.test(sourceDate) && age>0 && age<=14*86400000;
      }
      if(family==="capital")return sourceDate===creationWindow(w.prior.session)?.observation.session;
      if(family==="retail")return sourceDate===savingsDates(w.prior.session)?.[5];
      if(family==="earnings" || rule==="bond-duration")return sourceDate===w.prior.session;
      return sourceDate===(family==="international" || rule==="fund-ratings"?e.session:w.prior.session);
    },
  });
}

// Distinct from publisherSecondaryStudies. Those registrations explicitly
// forbid promotion. Only the immutable intake and evaluation machinery is shared.
export const dailyRuleTrials=dailyRuleIds.map(rule=>{
  const family=dailyRules[rule].family;
  const name=family==="capital"?"fund-flows" as const:family;
  return {rule,name,study:trialFor(rule)};
});
