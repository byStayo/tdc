import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {readFile} from "node:fs/promises";
import {isDeepStrictEqual} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {walkGroup} from "../lib/consensus/fifteen-walk-data.ts";
import {checkTraining,steps} from "../lib/consensus/family-additions.ts";
import {digest} from "../lib/consensus/history.ts";
import {originalIex} from "../lib/consensus/iex-source.ts";
import {iexHash,parseIex} from "../lib/consensus/iex-hours.ts";
import {matchHours,scoreIex,fit,type MatchedPredictions} from "../lib/consensus/iex-study.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const home=join(root,".consensus/private-research");
const dir=join(home,"iex-hours-v1");
const method="iex-final-hour-v1";
const policy="43df18d555c1b5dd5cb362ee3c6b428293491dcdf2abe3b06ee52df81dc9e06d";
const write=process.argv[2]==="--score";
async function pin(name:string,value:unknown){
  const file=join(dir,name+".json");
  if(write&&!await readResearchReceipt(file)){
    await durableDirectory(dir,0o700);
    await durableJSON(file,value,true);
  }
  if(!isDeepStrictEqual(await readResearchReceipt(file),value))throw Error("Missing or changed IEX "+name);
}
type Prior={fund:string;actual:number[];reference:number[][];models:{name:string;values:number[]}[]};
async function run(){
  if(process.argv.length>(write?3:2)||iexHash(await readFile(join(root,"docs/IEX_LAST_HOUR.md"),"utf8"))!==policy)
    throw Error("Use the fixed IEX protocol and optional --score");
  const prior=await readResearchReceipt<{predictions:Prior[]}>(join(home,"family-additions-v1/predictions.json"));
  const panel=await readResearchReceipt<{rows:{day:string;previous:string}[]}>(join(home,"fifteen-v1/inputs.json"));
  if(!prior||digest(prior)!=="ab2186e886c05ffa2538dfe0482dca11585c7f9b781473fc80f07af7e7c5b14a"||
    !panel||digest(panel)!=="d444f2e9ac194a7f36007ff220ebff1cacf554b199b57dbaf997fe45182725f9")
    throw Error("Unexpected historical controls");
  const selected=panel.rows.slice(0,165),days=selected.map(r=>r.day);
  if(digest(days)!=="f094cdff21ffbd9839f718b4586d59f27cf911ae9fb667e342371980f25f3c82")
    throw Error("Unexpected IEX training days");
  const {group,identity}=await walkGroup(root);
  const samples=group.map(x=>({fund:x.fund,rows:x.data.slice(0,days.length)}));
  checkTraining(samples);
  const coverage=[],forecasts:MatchedPredictions[]=[];
  for(const {fund,rows} of samples){
    const packet=await originalIex(root,"history",fund);
    if(!packet||rows.some((r,i)=>r.id!==fund+":"+days[i]))throw Error("Missing or displaced source");
    const parsed=parseIex(packet,fund,"history",new Date().toISOString());
    const data=matchHours(rows,selected.map(r=>r.previous),parsed.sessions);
    coverage.push({fund,packet:digest(packet),eligible:days.length-data.absent.length,missing:data.absent,
      skippedBuckets:parsed.sessions.reduce((a,r)=>a+r.missing+r.invalid,0)});
    if(!data.rows)continue;
    const p=prior.predictions.find(x=>x.fund===fund);
    const actual=rows.slice(65).map(r=>r.up),three=fit(data.rows,3),technical=fit(data.rows,4);
    const frequency=steps.flatMap(n=>Array<number>(20).fill(rows.slice(0,n).reduce((v,r)=>v+r.up,0)/n));
    const coin=Array<number>(100).fill(.5);
    if(!p||!isDeepStrictEqual(actual,p.actual)||!isDeepStrictEqual([three,frequency,coin],p.reference)||
      !isDeepStrictEqual(technical,p.models.find(m=>m.name==="technicals")?.values))
      throw Error("Baseline replay failed for "+fund);
    const venue=fit(data.rows,5);
    forecasts.push({fund,actual,three,technical,frequency,coin,venue});
  }
  const views=forecasts.map(p=>({scope:p.fund,...scoreIex([p])}));
  if(forecasts.length===5)views.push({scope:"five",...scoreIex(forecasts)});
  const report={method,policy,identity:identity.joined,calendar:digest(days),coverage,
    predictions:digest(forecasts),views,pooled:forecasts.length===5,trainingOnly:true,approvals:0};
  await pin("predictions",forecasts);
  await pin("comparison",report);
  return {sha256:digest(report),pooled:report.pooled,observations:coverage.reduce((a,v)=>a+v.eligible,0),
    missing:coverage.filter(r=>r.missing.length).map(({fund,missing})=>({fund,missing})),
    results:views.map(r=>[r.scope,r.right,r.controls[0].right,r.controls[1].right,r.controls[1].gain,r.passed])};
}
const release=await acquirePublicationLock(root,"iex-hours-historical-comparison");
let failure:{error:unknown}|undefined;
try{console.log(JSON.stringify(await run()));}
catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
