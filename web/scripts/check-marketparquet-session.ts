/** Offline. Hold the publisher lock for a consistent view and emit only the comparison. */
import {readdir} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {closingInputs, closingSources} from "../lib/consensus/closing-inputs.ts";
import {digest} from "../lib/consensus/history.ts";
import {kibotPostCloseIssuerActions,nativeCapture} from "../lib/consensus/kibot-session-witnesses.ts";
import {ETF_SYMBOLS} from "../lib/consensus/marketparquet.ts";
import {compareSampleDay,type Control,type SampleEvaluation} from "../lib/consensus/marketparquet-sample-session.ts";
import {readPinnedMarketParquetSample,readWorkingMarketParquetSample} from "../lib/consensus/marketparquet-sample-snapshots.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";

const root=fileURLToPath(new URL("../",import.meta.url)), dir=join(root,".consensus/private-marketparquet");
const [day,...pins]=process.argv.slice(2);
const runName=/^sample-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/;
if(!/^\d{4}-\d\d-\d\d$/.test(day)||pins.length&&
    (pins.length!==3||!runName.test(pins[0])||pins.slice(1).some(pin=>!/^[a-f0-9]{64}$/.test(pin))))
  throw Error("Usage: consensus:check-marketparquet-session -- YYYY-MM-DD [RUN_FILE REPORT_SHA256 SAMPLE_SHA256]");

async function runReceipt() {
  const read=(path:string)=>readResearchReceipt<SampleEvaluation>(path);
  const current=pins.length?null:await read(join(dir,"sample-evaluation.json"));
  if(!pins.length&&(!current||current.through!==day))throw Error("Use the saved run and digests for this earlier date");
  const expected=pins[1]??digest(current);
  const names=pins.length?[pins[0]]:(await readdir(join(dir,"runs"))).filter(file=>
    runName.test(file)&&file.startsWith("sample-"+current!.evaluatedAt.slice(0,10))).sort().reverse();
  for(const name of names){
    const report=await read(join(dir,"runs",name));
    if(report&&digest(report)===expected)return {name,report,expected};
  }
  throw Error("Missing the original private evaluation run");
}

const release=await acquirePublicationLock(root,"marketparquet-sample-check");
let failure:{error:unknown}|undefined;
try {
  const {name,report,expected}=await runReceipt();
  const ledger=pins.length?await readPinnedMarketParquetSample(dir,[pins[2]]):await readWorkingMarketParquetSample(dir);
  const closing=await closingInputs(root,day,false);
  const folder=join(closingSources(root),day);
  const controls={} as Record<typeof ETF_SYMBOLS[number],Control>;
  for(const symbol of ETF_SYMBOLS){
    const {bar}=await nativeCapture(folder,symbol,day,false,async()=>{throw Error("Offline only");});
    const issuer=await kibotPostCloseIssuerActions(root,folder,symbol,day,undefined,false,true);
    if(!issuer.cashHistory?.length)throw Error("No verified issuer controls");
    controls[symbol]={open:bar.open,close:bar.close,cash:issuer.cashHistory};
  }
  const result=compareSampleDay(day,JSON.parse(closing.archive.toString("utf8")),ledger.data,report,controls,new Date().toISOString());
  console.log(JSON.stringify({...result,observedAt:closing.body.observedAt,replay:[day,name,expected,ledger.sha256]},null,2));
  if(result.matched!==ETF_SYMBOLS.length||result.eligibleOutcomes!==ETF_SYMBOLS.length)process.exitCode=2;
} catch(error){
  failure={error};
  throw error;
} finally{await finishPublicationLock(release,failure);}
