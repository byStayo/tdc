import {readFile,lstat} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {allChannels} from "./fifteen-calendar.ts";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {sha} from "../lib/consensus/confluence-inputs.ts";
import {scoreConfidence} from "../lib/consensus/fifteen-confidence.ts";
import {protocol,studyHome} from "../lib/consensus/fund-calendar-data.ts";
import type {ReaderData} from "../lib/consensus/fund-calendar-reader.ts";
import type {FundPredictions} from "../lib/consensus/fund-calendar-fit.ts";
import {frozen,home} from "../lib/consensus/fund-price-inputs.ts";
import {digest} from "../lib/consensus/history.ts";
import {fundCalendarStatus} from "../lib/consensus/private-fund-calendar.ts";
import {ownerOnly} from "../lib/consensus/private-replay-file.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";

const root=fileURLToPath(new URL("../",import.meta.url)), source=join(root,studyHome);
const directory=join(root,".consensus/private-research/fifteen-confidence-v1");
const plan="e7fa04e7ba0a083520a3bf7179014d00ad64ba7e8ab054a629edb35ea82aa0e6";
const compare="0d85f54346953e65bf743f381d2293857665ab1b3235dcad55d0fa1bbbebae56";
const second="d5cdd81d0bba19a8d9c7c1628ef33603558680094fc588d8bc937b400751a8a1";
const write=process.argv.length===3&&process.argv[2]==="--record";
if(!write&&process.argv.length!==2)throw Error("Expected --record or no arguments for a read-only replay");

async function run(){
  const verified=await fundCalendarStatus(root);
  if(!verified||verified==="review"||!verified.prices||verified.prices==="review"||
    sha(await readFile(join(root,"docs/FIFTEEN_CONFIDENCE.md")))!==plan||
    digest(await readResearchReceipt(join(root,home,"scores.json")))!==second)
    throw Error("Missing verified provider comparison or changed research plan");
  const report=await readResearchReceipt<{reader:Omit<ReaderData,"results">;forecasts:string}>(join(source,"comparison.json"));
  const index=await readResearchReceipt<{records:string[]}>(join(source,"forecasts.json"));
  if(!report||digest(report)!==compare||report.forecasts!==frozen||!index||digest(index)!==frozen||
    !isDeepStrictEqual(report.reader.channels,allChannels))
    throw Error("Different forecast controls");
  const results=[];
  for(const [k,fund] of RANGE_FUNDS.entries()){
    const packet=await readResearchReceipt<{prediction:FundPredictions}>(join(source,"predictions-"+fund+".json"));
    const view=report.reader.funds[k];
    if(!packet||digest(packet)!==index.records[k]||packet.prediction.fund!==fund||view.fund!==fund||
       view.tests.length!==protocol.forecasts[k]||verified.prices.measurements[k].test.sameLabel!==view.tests.length)
      throw Error("Wrong cohort or provider comparison");
    const data=view.tests.map(row=>{
      const window=packet.prediction.folds[row.fold],i=window.days.indexOf(row.day);
      const {fits,prevalence,selectEnds}=window.extended;
      const one=(key:string)=>fits.find(m=>m.id===key)!.forecasts[i];
      if(i<0||row.joint!==one("joint")||prevalence!==view.windows[row.fold].prevalence||
         selectEnds.slice(0,10)>=row.day||row.calls.some((p,j)=>p!==one("only-"+allChannels[j])))
        throw Error("Forecast replay did not align");
      return {...row,twelve:one("twelve"),macro:one("macro"),prevalence};
    });
    results.push({fund,...scoreConfidence(data)});
  }
  const record={plan,compare,second,frozen,channels:allChannels,results};
  if(write)await durableDirectory(directory,0o700);
  const stat=await lstat(directory);
  if(!stat.isDirectory()||!ownerOnly(stat))throw Error("Require a private study directory");
  const path=join(directory,"results.json");
  if(write&&await readResearchReceipt(path)===null)await durableJSON(path,record,true);
  if(!isDeepStrictEqual(record,await readResearchReceipt(path)))throw Error("Private confidence results do not reproduce");
  return {sha256:digest(record),tests:results.reduce((n,r)=>n+r.summary.n,0),
    eligibleForMoreResearch:results.flatMap(r=>r.summary.methods).filter(m=>m.cleared).length,
    changedLiveVotes:0};
}
const release=await acquirePublicationLock(root,"historical-confidence");
let failure;
try{console.log(JSON.stringify(await run()));}
catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
