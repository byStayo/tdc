/** Caller holds the publisher lock. Offline and private, with no option to start a new closing study. */
import {readdir,readFile} from "node:fs/promises";
import {join} from "node:path";
import {closingInputs,closingSources,readClosingTask} from "./closing-inputs.ts";
import {exchangeSession,EXCHANGE_CALENDAR,trailingExchangeSessions} from "./exchange-calendar.ts";
import {digest} from "./history.ts";
import {kibotPostCloseIssuerActions,nativeCapture} from "./kibot-session-witnesses.ts";
import {ETF_SYMBOLS} from "./marketparquet.ts";
import {compareSampleDay,type Control,type SampleEvaluation} from "./marketparquet-sample-session.ts";
import {preserveMarketParquetSample,readPinnedMarketParquetSample,readWorkingMarketParquetSample} from "./marketparquet-sample-snapshots.ts";
import {readSampleCheck,sampleRunName,saveSampleCheck,type SampleCheck} from "./marketparquet-session-status.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

const folderFor=(root:string)=>join(root,".consensus/private-marketparquet");
const read=(path:string)=>readResearchReceipt<SampleEvaluation>(path);
const now=()=>new Date().toISOString();

async function runReceipt(dir:string,day:string,pins:string[]){
  const current=pins.length?null:await read(join(dir,"sample-evaluation.json"));
  if(!pins.length&&(!current||current.through!==day))throw Error("Use the saved run and digests for this earlier date");
  const expected=pins[1]??digest(current);
  const names=pins.length?[pins[0]]:(await readdir(join(dir,"runs"))).filter(file=>
    sampleRunName.test(file)&&file.startsWith("sample-"+current!.evaluatedAt.slice(0,10))).sort().reverse();
  for(const name of names){
    const report=await read(join(dir,"runs",name));
    if(report&&digest(report)===expected)return {name,report,expected};
  }
  throw Error("Missing the original private evaluation run");
}

export async function replaySampleSession(root:string,day:string,pins:string[]=[],record=false){
  if(!/^\d{4}-\d\d-\d\d$/.test(day)||!exchangeSession(day)||pins.length&&
      (record||pins.length!==3||!sampleRunName.test(pins[0])||pins.slice(1).some(pin=>!/^[a-f0-9]{64}$/.test(pin))))
    throw Error("Usage: consensus:check-marketparquet-session -- YYYY-MM-DD [--record-board | RUN_FILE REPORT_SHA256 SAMPLE_SHA256]");
  const dir=folderFor(root);
  const {name,report,expected}=await runReceipt(dir,day,pins);
  const ledger=pins.length?await readPinnedMarketParquetSample(dir,[pins[2]]):await readWorkingMarketParquetSample(dir);
  const closing=await closingInputs(root,day,false);
  const folder=join(closingSources(root),day);
  const offline=async()=>{throw Error("Offline only");};
  const controls={} as Record<typeof ETF_SYMBOLS[number],Control>;
  for(const {fund:symbol,cash} of closing.body.funds){
    const {bar}=await nativeCapture(folder,symbol,day,false,offline);
    const issuer=await kibotPostCloseIssuerActions(root,folder,symbol,day,undefined,false,true);
    if(!issuer.cashHistory?.length)throw Error("No verified issuer controls");
    controls[symbol]={open:bar.open,close:bar.close,cash:issuer.cashHistory};
    // closingInputs has already checked these exact as-traded and split-only
    // pairs, including the prior session when a cash distribution was due.
    if(cash){
      const prior=trailingExchangeSessions(EXCHANGE_CALENDAR.from,day).at(-2);
      if(!prior)throw Error("Missing the preceding ex-date boundary");
      const {bar:base}=await nativeCapture(join(closingSources(root),prior),symbol,prior,false,offline);
      controls[symbol].prior={session:prior,open:base.open,close:base.close};
    }
  }
  const result=compareSampleDay(day,JSON.parse(closing.archive.toString("utf8")),ledger.data,report,controls,now());
  if(record){
    if(await preserveMarketParquetSample(dir)!==ledger.sha256)throw Error("Original sample changed during replay");
    const pick=(predicate:(row:typeof result.funds[number])=>boolean)=>result.funds.filter(predicate).map(r=>r.fund);
    await saveSampleCheck(root,day,result.edition,closing.archive,
      {run:name,reportSha256:expected,sampleSha256:ledger.sha256,closingSha256:closing.sha256},
      {matched:pick(r=>r.matched),eligible:pick(r=>r.eligible),exDates:pick(r=>r.exDate),adjusted:pick(r=>r.boundary==="verified")});
  }
  return {...result,observedAt:closing.body.observedAt,replay:[day,name,expected,ledger.sha256]};
}

// Weekday preparation may finish a requested check from local files only.
// A different working date is never used as the requested session.
export async function prepareLatestSampleCheck(root:string,session=priorRegularDay(now())){
  const task=await readClosingTask(root,session);
  if(!task)return {status:"no_request",session};
  const {edition}=task.body;
  const archive=await readFile(join(root,"public/consensus",edition+".json"));
  const count=(row:SampleCheck)=>({status:"checked",session,matched:row.matched.length,
    eligible:row.eligible.length,exDates:row.exDates.length,adjusted:row.adjusted.length});
  const existing=await readSampleCheck(root,session,edition,archive,now());
  if(existing==="review")return {status:"review",session};
  if(existing)return count(existing);
  const report=await read(join(folderFor(root),"sample-evaluation.json"));
  if(!report||report.through<session)return {status:"awaiting_sample",session};
  if(report.through!==session)return {status:"review",session};
  await replaySampleSession(root,session,[],true);
  const saved=await readSampleCheck(root,session,edition,archive,now());
  if(!saved||saved==="review")return {status:"review",session};
  return count(saved);
}
