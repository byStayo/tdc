import {lstat,readFile} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import type {FifteenEvidence} from "./fifteen-calendar.ts";
import {fifteenHome} from "../lib/consensus/fifteen-history.ts";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {sha} from "../lib/consensus/confluence-inputs.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {attachPrices,individualInputs,protocol,studyHome} from "../lib/consensus/fund-calendar-data.ts";
import {predictCalendar,type FundPredictions} from "../lib/consensus/fund-calendar-fit.ts";
import {digest} from "../lib/consensus/history.ts";

const root=fileURLToPath(new URL("../",import.meta.url)),folder=join(root,studyHome);
const [mode,...extra]=process.argv.slice(2);
if(extra.length||mode&&!["--calendar","--prices","--forecast","--score"].includes(mode))
  throw Error("Expected --calendar, --prices, --forecast, --score or no flag for replay");

async function commit<T>(name:string,value:T,create:boolean) {
  const path=join(folder,name+".json");
  const saved=await readResearchReceipt<T>(path);
  if(saved===null&&create) {
    if(Buffer.byteLength(JSON.stringify(value,null,2))>=4_000_000)throw Error("Oversized private record");
    await durableJSON(path,value,true);
  }else if(!isDeepStrictEqual(saved,value))throw Error("Missing or changed record: "+name);
  const checked=await readResearchReceipt<T>(path);
  if(!checked||!isDeepStrictEqual(checked,value))throw Error("Record did not replay: "+name);
  return checked;
}

async function study(){
  if(mode==="--calendar")await durableDirectory(folder,0o700);
  const dir=await lstat(folder);
  if(!dir.isDirectory()||dir.mode&0o077||process.getuid&&dir.uid!==process.getuid())throw Error("Expected a private folder");
  const inputs=await individualInputs(root);
  const evidence=await commit("calendar",inputs.evidence,mode==="--calendar");
  if(mode==="--calendar")return {status:"inputs_sealed",digest:digest(evidence),inputs:evidence.inputs,
    dates:evidence.calendars.map(({fund,days,extra})=>({fund,days:days.length,added:extra.length}))};
  const {identity,group,reference}=await attachPrices(root,inputs,evidence);
  await commit("prices",identity,mode==="--prices");
  if(mode==="--prices")return {status:"verified_domestic_prices",digest:identity.joined,
    actual:group.map(g=>g.data.length),test:protocol.forecasts};
  if(identity.joined!=="692278c19f26966ac92aac0cd313cb498ac0dcbc55b125a16208d58be9c17cbc")
    throw Error("Joined training identity changed");
  const code=await Promise.all(["fund-calendar-fit","fund-calendar-data","fifteen-walk","learning","model"]
    .map(async name=>sha(await readFile(join(root,"lib/consensus/"+name+".ts")))));
  type Batch={identity:typeof identity;code:string[];prediction:FundPredictions};
  const saved:Batch[]=[];
  const start=performance.now();
  for(const [i,g] of group.entries()){
    const name="predictions-"+g.fund;
    const earlier=await readResearchReceipt<Batch>(
      join(folder,name+".json"));
    if(mode==="--score"&&!earlier)throw Error("Seal all forecasts first");
    const prediction=mode&&earlier?earlier.prediction:predictCalendar(g,reference[i]);
    const item={identity,code,prediction};
    await commit(name,item,mode==="--forecast");
    saved.push(item);
    console.error(g.fund,earlier&&mode?"verified":"replayed",Math.round((performance.now()-start)/1000)+"s");
  }
  const index={identity,code,records:saved.map(digest)};
  await commit("forecasts",index,mode==="--forecast");
  if(mode==="--forecast")return {status:"sealed",predictions:digest(index),verified:750,
    total:protocol.forecasts.reduce((n,a)=>n+a,0)};
  const {scoreFund}=await import("../lib/consensus/fund-calendar-score.ts");
  const results=group.map((g,i)=>scoreFund(g,saved[i].prediction));
  const {displayDates}=await import("../lib/consensus/fund-calendar-reader.ts");
  const original=await readResearchReceipt<FifteenEvidence["panel"]>(join(root,fifteenHome,"inputs.json"));
  if(!original)throw Error("Missing original screening record");
  const reader=displayDates(original,group,saved.map(batch=>batch.prediction));
  const report={identity,forecasts:digest(index),results,reader};
  await commit("comparison",report,mode==="--score");
  const total=(n:(row:typeof results[number])=>number)=>results.reduce((sum,row)=>sum+n(row),0);
  return {status:"private_exploration",sha256:digest(report),all:total(row=>row.all.days),
    additional:total(row=>row.added.days),models:total(r=>r.models.filter(m=>m.cleared).length),
    families:total(r=>r.families.filter(m=>m.cleared).length),activeVotesAdded:0};
}

const release=await acquirePublicationLock(root,"historical-fund-calendars");
let failure:{error:unknown}|undefined;
try {console.log(JSON.stringify(await study()));}
catch(error){failure={error};throw error;}
finally {await finishPublicationLock(release,failure);}
