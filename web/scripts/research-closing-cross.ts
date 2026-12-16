import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableJSON} from "../lib/publication-storage.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {digest} from "../lib/consensus/history.ts";
import {prelaunchPrices} from "../lib/consensus/prelaunch-domestic-prices.ts";
import {secondSource,plan,frozen} from "../lib/consensus/fund-price-inputs.ts";
import {crossHome,method,protocol,prices,omissionPlan,historicalCrosses} from "../lib/consensus/closing-cross-source.ts";
import {crossCalendar,crossForecasts,crossScores} from "../lib/consensus/closing-cross-model.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const write=process.argv[2]==="--score";
async function seal(name:string,value:unknown){
  const path=join(root,crossHome,name+".json");
  if(write&&!await readResearchReceipt(path))await durableJSON(path,value,true);
  if(!isDeepStrictEqual(await readResearchReceipt(path),value))throw Error("Missing or changed private record "+name);
  return digest(value);
}
async function run(){
  if(process.argv.length!==(write?3:2))throw Error("Pass --score for the first private test or omit arguments to replay");
  const series=await historicalCrosses(root);
  const identity=await Promise.all(["closing-cross-source","closing-cross-model","learning","model"].map(async name=>
    createHash("sha256").update(await readFile(join(root,"lib/consensus/"+name+".ts"))).digest("hex")));
  const source=await Promise.all(series.map(async cross=>({fund:cross.fund,...await secondSource(root,cross.fund)})));
  const second=source.map(({fund,raw,splits})=>({fund,raw,splits}));
  if(digest({plan,frozen,second})!==prices)throw Error("Changed domestic source identities");
  const calendars=source.map((r,i)=>crossCalendar(r.bars,series[i]));
  const intake=await seal("inputs",{method,protocol,omissionPlan,prices,identity,
    sources:series.map(s=>({fund:s.fund,hash:s.hash,unavailable:s.unavailable})),cohorts:calendars.map(c=>digest(c))});
  const panels=calendars.map(crossForecasts);
  const predictions=await seal("forecasts",{intake,panels});
  const other=await prelaunchPrices(root);
  const comparisons=panels.map((panel,i)=>{
    if(panel.fund!==other[i].fund||panel.fund!==source[i].fund)throw Error("Misaligned price panels");
    return crossScores(panel,source[i].bars,other[i].prices);
  });
  const report=await seal("results",{predictions,comparisons});
  return {report,regularCalls:panels.reduce((s,p)=>s+p.calls.length,0),
    candidateFunds:comparisons.filter(r=>r.canReview).map(r=>r.fund),
    funds:comparisons.map(({fund,coverage,marketHistory:m,kibot:k,different})=>({
      fund,coverage,n:m.overall.n,labelsDifferent:different.length,
      hits:m.overall.augmented.hits,up:m.overall.ups,controlHits:m.overall.control.hits,
      brier:m.overall.augmented.brier,delta:m.overall.improvement,lower:m.lower,secondDelta:k.overall.improvement}))};
}
const release=await acquirePublicationLock(root,"historical-closing-auctions");
let failure:{error:unknown}|undefined;
try{console.log(JSON.stringify(await run()));}
catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
