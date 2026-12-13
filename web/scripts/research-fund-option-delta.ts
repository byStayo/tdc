import {createHash} from "node:crypto";
import {readFile,readdir} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import type {SessionPrice} from "../lib/consensus/evaluation.ts";
import {extendedResearchSession,extendedResearchSessions} from "../lib/consensus/extended-research-calendar.ts";
import {digest,verifyPublicationTree} from "../lib/consensus/history.ts";
import {isFullKibotSession} from "../lib/consensus/kibot.ts";
import {chronologicalSplit,predict,trainCandidate,type TrainingRow} from "../lib/consensus/learning.ts";
import {exposureDay,exposureRank,type ExposureDay} from "../lib/consensus/option-delta.ts";
import {readOptionEvidence} from "../lib/consensus/option-profile-source.ts";
import {boundary,controlHash,prelaunchPrices} from "../lib/consensus/prelaunch-domestic-prices.ts";
import {RANGE_FUNDS,type RangeFund} from "../lib/consensus/regular-session-range.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {newYorkTimestamp} from "../lib/consensus/time.ts";
import {joltsIntervals} from "./research-jolts-iwm.ts";

const policy="c0507a575e99b742e2ebc3764c0146557f4a8524caf196490132016f7c58331e";
const native="0afbc98d0d8802b117f3c247b488ab6ead93d1d362f4642c13dfcf0a6397fa4b";
const november={
  "SPY": "f015bdcdc5d9d58bb94fb5417e98f3c241e651abcdd63cc9e4867fd362c2aff9",
  "QQQ": "e81b00431fc1bf3ac4a33a3340958dec7e5975d3bbf8f9f1891bf202b704322e",
  "IWM": "7fd7fee2579d928775b8d84c5606d7ddd2363ae4dd030f2646096960fb195f98",
  "DIA": "b3fd07775e699530494e040258de47d7067083997e4d8f1099156efb685aed7e",
  "TLT": "eadbdd1e7eb307d439b4e04970a21aa46156f42fa8510ff014332fc32e9b0548"
};
const through="2026-11-02", first="2025-12-11";
const method="prelaunch-etf-delta-v1";
const packetAt="2026-12-13T07:22:18.480Z";
const hashFile=async(path:string)=>createHash("sha256").update(await readFile(path)).digest("hex");
const files=["scripts/research-fund-option-delta.ts","scripts/research-jolts-iwm.ts",
  ...["option-delta","option-profile-source","prelaunch-domestic-prices","learning","model","kibot",
      "extended-research-calendar","research-session-calendar"].map(name=>"lib/consensus/"+name+".ts")];
type Vintage={capturedAt:string;sha256:string;data:{ticker:string;window:string;series:unknown[]}};
type Point={day:string;source:string;issuedAt:string;closeAt:string;features:[number,number]};

export function matchedExposure(older:unknown[],recent:unknown[]) {
  const one=(rows:unknown[])=>{
    const map=new Map<string,ExposureDay>();
    let previous="";
    for(const value of rows){
      const day=exposureDay(value);
      if(day.date<=previous || !extendedResearchSession(day.date))throw Error("Unordered or invalid exposure session");
      if(day.date<=through)map.set(day.date,day);
      previous=day.date;
    }
    return map;
  };
  const old=one(older),current=one(recent);
  for(const [date,day] of current)if(!same(old.get(date),day))throw Error("A prelaunch option row differs between vintages");
  return current;
}

export function deltaCohort(days:Map<string,ExposureDay>) {
  const sessions=extendedResearchSessions("2025-12-01",through);
  const rows:Point[]=[], excluded:{day:string;reason:string}[]=[];
  for(const [i,day] of sessions.entries()){
    if(day<first)continue;
    const target=extendedResearchSession(day)!;
    if(!isFullKibotSession(target.openAt,target.closeAt)){
      excluded.push({day,reason:"early_close"});
      continue;
    }
    // Count exchange sessions, never the number of source records.
    const dates=sessions.slice(Math.max(i-25,0),Math.max(i-4,0));
    if(dates.length!==21 || dates.some(d=>!days.has(d))){
      excluded.push({day,reason:"missing_or_short_history"});
      continue;
    }
    const source=dates.at(-1)!;
    const issuedAt=newYorkTimestamp(day.replaceAll("-","")+"T080000")!;
    if(source!==sessions[i-5] || issuedAt>=target.openAt || target.closeAt>=boundary)
      throw Error("Unexpected comparison clock");
    if(dates.some(d=>days.get(d)!.date!==d))throw Error("Mismatched date in option window");
    rows.push({day,source,issuedAt,closeAt:target.closeAt,features:exposureRank(dates.map(d=>days.get(d)!))});
  }
  return {rows,excluded};
}

function metadata(fund:RangeFund,rows:Point[]):TrainingRow[] {
  return rows.map(r=>({id:fund+":"+r.day,engineVersion:method,issuedAt:r.issuedAt,
    labelKnownAt:r.closeAt,features:r.features,up:0}));
}

async function roster(root:string) {
  const folder=join(root,".consensus/private-sentisense");
  const names=await readdir(folder);
  const data=await readOptionEvidence(root,packetAt);
  if(data.length!==RANGE_FUNDS.length)throw Error("Incomplete option histories");
  return Promise.all(RANGE_FUNDS.map(async(fund,i)=>{
    const matching=names.filter(name=>new RegExp("^"+fund+"-20261118T[0-9]{6}Z[.]json$").test(name));
    if(matching.length!==1)throw Error("Ambiguous November options file");
    const path=join(folder,matching[0]);
    const old=await readResearchReceipt<Vintage>(path);
    const current=data[i];
    if(!old || await hashFile(path)!==november[fund] || !/^[0-9a-f]{64}$/.test(old.sha256) ||
       new Date(old.capturedAt).toISOString().slice(0,10)!=="2026-11-18" ||
       old.data?.ticker!==fund || old.data.window!=="1y" || old.data.series?.length!==252 ||
       exposureDay(old.data.series.at(-1)).date!=="2026-11-17" ||
       current.rows.length!==252 || current.signal.instruments.join()!==fund ||
       current.signal.source.sha256!==native || current.signal.source.retrievedAt!==packetAt)
      throw Error("Option file identity or session differs for "+fund);
    const days=matchedExposure(old.data.series,current.rows);
    if(days.size!==224)throw Error("Unexpected common option dates");
    const {rows,excluded}=deltaCohort(days);
    const {train,validation,test}=chronologicalSplit(metadata(fund,rows));
    if(rows.length<120 || test.length<20 || train.length+validation.length+test.length!==rows.length)
      throw Error("Insufficient fixed comparison");
    return {fund,matched:days.size,rows,excluded,train:train.length,validation:validation.length,test:test.length};
  }));
}

export function measureDelta(fund:RangeFund,rows:Point[],prices:SessionPrice[]) {
  const byDay=new Map(prices.map(p=>[p.session,p]));
  if(byDay.size!==prices.length)throw Error("Duplicate prelaunch target");
  const combined=metadata(fund,rows);
  for(const [i,row] of rows.entries()){
    const clock=extendedResearchSession(row.day), p=byDay.get(row.day);
    if(!p || !clock || row.closeAt!==clock.closeAt || p.openAt!==clock.openAt || p.closeAt!==clock.closeAt ||
        row.issuedAt>=clock.openAt || p.closeAt>=boundary || !isFullKibotSession(p.openAt,p.closeAt) ||
        ![p.open,p.close].every(n=>Number.isFinite(n)&&n>0))throw Error("Wrong price date, session or launch boundary");
    combined[i].up=p.close>p.open?1:0;
  }
  const model=trainCandidate(combined,boundary);
  const control=trainCandidate(combined.map(r=>({...r,features:r.features.slice(0,1)})),boundary);
  if(model.status!=="evaluated"||control.status!=="evaluated"||!same(model.split,control.split)||
     model.baseRateBrier!==control.baseRateBrier || model.coinBrier!==control.coinBrier)
    throw Error("No matched chronological comparison");
  const {train,test}=chronologicalSplit(combined);
  const rate=train.reduce((s,r)=>s+r.up,0)/train.length;
  const uncertainty=joltsIntervals(test.map(r=>{
    const loss=(p:number)=>(r.up-p)**2;
    const full=loss(predict(model.model,r.features));
    return [loss(predict(control.model,r.features.slice(0,1)))-full,loss(rate)-full,loss(.5)-full];
  }));
  const coefficient=model.model.weights[1];
  return {fund,samples:rows.length,...model.split,control:control.candidateBrier,
    combined:model.candidateBrier,trainingBase:model.baseRateBrier,coin:model.coinBrier,
    coefficient,uncertainty,passed:model.promoted&&coefficient>0&&uncertainty.every(d=>d.mean>.01&&d.correctedLower>0),
    controlHash:control.datasetHash,combinedHash:model.datasetHash};
}

export async function study(root:string,mode:"reserve"|"evaluate"|"replay"){
  if(await hashFile(join(root,"docs/FUND_OPTION_DELTA_STUDY.md"))!==policy)throw Error("The signed exposure plan changed");
  const implementation=await Promise.all(files.map(f=>hashFile(join(root,f))));
  const cohorts=await roster(root);
  const folder=join(root,".consensus/private-fund-option-delta/v1");
  const record={method,policy,native,november,controlHash,boundary,implementation,cohorts};
  const path=join(folder,"roster.json"), output=join(folder,"comparison.json");
  if(mode==="reserve"){
    await durableDirectory(folder,0o700);
    if(!await readResearchReceipt(path))
      await durableJSON(path,{at:new Date().toISOString(),record},true);
  }
  const saved=await readResearchReceipt<{at:string;record:typeof record}>(path);
  if(!saved || !same(saved.record,record) || new Date(saved.at).toISOString()!==saved.at ||
      saved.at<=packetAt || saved.at>new Date().toISOString())throw Error("Missing or changed exposure reservation");
  const reservation=digest(saved);
  if(mode==="reserve")return {status:"reserved",reservation,cohorts:cohorts.map(({fund,matched,rows,train,validation,test})=>
    ({fund,matched,samples:rows.length,train,validation,test}))};
  const earlier=await readResearchReceipt(output);
  if(!earlier && mode==="replay")throw Error("No saved exposure comparison");
  const {history}=await verifyPublicationTree(root);
  if(history[0]?.issuedAt!==boundary)throw Error("Changed prelaunch boundary");
  const prices=await prelaunchPrices(root);
  const comparisons=cohorts.map(({fund,rows},i)=>{
    if(prices[i]?.fund!==fund)throw Error("Price roster mismatch");
    return {...measureDelta(fund,rows,prices[i].prices),priceHash:prices[i].hash};
  });
  const report={method,policy,reservation,comparisons};
  if(!earlier)await durableJSON(output,report,true);
  if(!same(await readResearchReceipt(output),report))throw Error("Different historical exposure result");
  return {status:earlier?"reproduced":"evaluated",digest:digest(report),comparisons:comparisons.map(
    ({fund,train,validation,test,control,combined,trainingBase,coin,passed})=>
      ({fund,train,validation,test,control,combined,trainingBase,coin,passed}))};
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const mode=process.argv[2];
  if(process.argv.length!==3 || (mode!=="reserve" && mode!=="evaluate" && mode!=="replay"))
    throw Error("Expected reserve, evaluate or replay");
  const root=fileURLToPath(new URL("../",import.meta.url));
  const release=await acquirePublicationLock(root,"fund-option-delta");
  let failure;
  try{console.log(JSON.stringify(await study(root,mode)));}
  catch(error){failure={error};throw error;}
  finally{await finishPublicationLock(release,failure);}
}
