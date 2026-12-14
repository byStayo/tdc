/** One prelaunch information-seeking comparison. `--collect` only acquires
 * aggregate counts. A fit requires a pinned original and a sealed panel.
 * There is no live reader, witness, trading signal or daily job here. */
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {durableJSON} from "../lib/publication-storage.ts";
import {extendedResearchSession, extendedResearchSessions} from "../lib/consensus/extended-research-calendar.ts";
import {digest} from "../lib/consensus/history.ts";
import {isFullKibotSession} from "../lib/consensus/kibot.ts";
import {brierScore,chronologicalSplit,fitLogisticModel,predict,type TrainingRow} from "../lib/consensus/learning.ts";
import {pairedLossEvidence} from "../lib/consensus/learning-audit.ts";
import {prelaunchPrices} from "../lib/consensus/prelaunch-domestic-prices.ts";
import {RANGE_FUNDS,type RangeFund} from "../lib/consensus/regular-session-range.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {newYorkTimestamp} from "../lib/consensus/time.ts";

const path=fileURLToPath(import.meta.url), web=resolve(path,"../..");
const method="page-attention-v1", folder=join(web,".consensus/private-research",method);
const policy="a5d0e487e2313ae61c433ebddf425fd891d321b31420fd7be6e312c2673b1d63";
const url="https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia.org/all-access/user/Stock_market_crash/";
const sourcePin="85caefecb802107c2239a5937b9ff58a65e70b5e40dbef907066aa562a0e3c1d";
const kinds=["daily","monthly"] as const;
type Frequency=typeof kinds[number];
type Delivery={source:string; capturedAt:string; sha256:string; raw:string};
type Source=Record<Frequency,Delivery>;
const sha=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const utcDay=86400000;
const day=(start:string,delta:number)=>new Date(Date.parse(start)+delta*utcDay).toISOString().slice(0,10);
const request=(k:Frequency)=>url+k+"/20211201/20261031";
function check(condition:unknown,issue:string):asserts condition {
  if(!condition)throw Error("Check page attention "+issue);
}

export async function downloadPageCounts(k:Frequency,fetcher:typeof fetch=fetch):Promise<Delivery>{
  const source=request(k);
  const res=await fetcher(source,{headers:{"user-agent":"TheDailyConsensusResearch/1.0 (https://thedailyconsensus.com/)",accept:"application/json"},
    signal:AbortSignal.timeout(18000),redirect:"error",credentials:"omit"});
  check(res.status===200 && res.url===source && res.body && res.headers.get("content-type")?.startsWith("application/json"),"delivery");
  const chunks:Buffer[]=[];
  let total=0;
  const reader=res.body.getReader();
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      check(total<=700000,"body size");
      chunks.push(Buffer.from(value));
    }
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  const bytes=Buffer.concat(chunks), raw=new TextDecoder("utf8",{fatal:true}).decode(bytes);
  check(Buffer.from(raw).equals(bytes),"encoding");
  return {source,capturedAt:new Date().toISOString(),sha256:sha(bytes),raw};
}

function decode(delivery:Delivery,k:Frequency) {
  const {source,capturedAt,sha256,raw}=delivery;
  check(source===request(k) && new Date(capturedAt).toISOString()===capturedAt &&
    capturedAt>="2026-12-14T23:11:00.000Z" && capturedAt<=new Date().toISOString() &&
    typeof raw==="string" && Buffer.byteLength(raw)<=700000 && sha(raw)===sha256,k+" original");
  const items=JSON.parse(raw).items;
  check(Array.isArray(items),k+" items");
  const counts=new Map<string,number>();
  for(let d="2021-12-01",i=0;d<="2026-10-31";d=day(d,1)){
    if(k==="monthly" && !d.endsWith("-01"))continue;
    const item=items[i++];
    check(item?.project==="en.wikipedia" && item.article==="Stock_market_crash" &&
      item.access==="all-access" && item.agent==="user" && item.granularity===k &&
      item.timestamp===d.replaceAll("-","")+"00" && Number.isSafeInteger(item.views) &&
      item.views>0 && item.views<1e10,k+" entry "+d);
    counts.set(d,item.views);
  }
  check(items.length===counts.size,k+" length");
  return counts;
}

export function pageCounts(source:Source){
  const days=decode(source.daily,"daily"), months=decode(source.monthly,"monthly");
  const totals=new Map<string,number>();
  for (const [date,n] of days) {
    const month=date.slice(0,7)+"-01";
    totals.set(month,(totals.get(month)??0)+n);
  }
  check(months.size===59 && totals.size===months.size && [...months].every(([m,n])=>totals.get(m)===n),
    "monthly reconciliation");
  return days;
}

export function pageAttention(d:string,counts:ReadonlyMap<string,number>) {
  let recent=0,previous=0;
  for(let lag=2;lag<=36;lag++){
    const n=counts.get(day(d,-lag));
    check(n!==undefined && Number.isSafeInteger(n) && n>0,"lookback");
    if(lag<=8)recent+=n;
    else previous+=n;
  }
  return {session:d,through:day(d,-2),logChange:Math.log(4*recent/previous)};
}

function panel(data:Source) {
  const counts=pageCounts(data);
  const full=extendedResearchSessions("2022-01-03","2026-11-02").filter(d=>{
    const s=extendedResearchSession(d)!;
    return isFullKibotSession(s.openAt,s.closeAt);
  });
  const rows=full.slice(5).map(d=>pageAttention(d,counts));
  check(rows.length>=500 && rows.at(-1)?.session==="2026-11-02" && new Set(rows.map(r=>r.logChange)).size>1,"calendar");
  return {method,policy,days:counts.size,months:59,delivery:digest(data),inputs:kinds.map(k=>data[k].sha256),full,rows};
}

async function firstOrSame(filename:string,record:unknown,allowWrite:boolean){
  const file=join(folder,filename+".json"), old=await readResearchReceipt<unknown>(file);
  if(old===null && allowWrite)await durableJSON(file,record,true);
  else check(old!==null && digest(old)===digest(record),filename+" receipt");
}

async function input(collect:boolean) {
  check(sha(await readFile(join(web,"docs/PAGE_ATTENTION_STUDY.md")))===policy,"policy");
  const original=await readResearchReceipt<Source>(join(folder,"originals.json"));
  check(collect || original,"missing receipt, use --collect first");
  const data=original??{daily:await downloadPageCounts("daily"),monthly:await downloadPageCounts("monthly")};
  const verified=panel(data);
  // A second owner can reproduce the native response. Local retrieval clocks
  // stay in that owner's immutable receipt, outside the common input pin.
  const {delivery:received,...observations}=verified;
  check(received===digest(data) && digest(observations)===sourcePin,"source pin");
  if(collect && !original)await firstOrSame("originals",data,true);
  const {full,rows,...meta}=verified;
  if(collect)console.log(JSON.stringify({...meta,targets:rows.length,first:rows[0].session,last:rows.at(-1)!.session,panel:digest(verified)}));
  await firstOrSame("panel",verified,collect);
  return verified;
}

type Bar=Awaited<ReturnType<typeof prelaunchPrices>>[number]["prices"][number];
type Panel=ReturnType<typeof panel>;
const alpha=0.01/(15*9*3);
export function priceFeatures(previous:readonly Bar[]) {
  check(previous.length===5,"price lookback");
  const x=previous.map(({session,openAt,closeAt,open,close},i)=>{
    const s=extendedResearchSession(session);
    check(s && s.openAt===openAt && s.closeAt===closeAt && isFullKibotSession(openAt,closeAt) &&
      (!i || previous[i-1].session<session) && [open,close].every(n=>Number.isFinite(n) && n>0),"price control");
    return Math.log(close/open);
  });
  return [x[4],x.reduce((a,b)=>a+b,0)/5,x.reduce((a,b)=>a+Math.abs(b),0)/5];
}

export function fitPageModel(rows:TrainingRow[]){
  const {train,validation,test}=chronologicalSplit(rows);
  check(train.length===Math.floor(rows.length*0.6) && train.length+validation.length===Math.floor(rows.length*0.8) &&
    test.length===rows.length-train.length-validation.length && new Set(train.map(r=>r.up)).size===2 &&
    train.every(r=>r.labelKnownAt<validation[0].issuedAt) && validation.every(r=>r.labelKnownAt<test[0].issuedAt),
    "chronological split");
  const model=[0.01,0.1,1,10].map(p=>fitLogisticModel(train,p)).map(m=>({
    model:m,loss:brierScore(validation,r=>predict(m,r.features)),
  })).sort((a,b)=>a.loss-b.loss)[0].model;
  return {model,train,validation,test};
}

function oneFund(panel:Panel,fund:RangeFund,bars:Bar[]){
  const byDay=new Map(bars.map(bar=>[bar.session,bar]));
  check(byDay.size===bars.length,"duplicate price date");
  const prices=panel.full.map(date=>{
    const row=byDay.get(date),clock=extendedResearchSession(date);
    check(row && clock && row.openAt===clock.openAt && row.closeAt===clock.closeAt &&
      isFullKibotSession(row.openAt,row.closeAt) && [row.open,row.close].every(n=>Number.isFinite(n)&&n>0),"price clock");
    return row;
  });
  let ties=0;
  const rows=panel.rows.map(({session,through,logChange},i):TrainingRow=>{
    const prior=prices.slice(i,i+5), target=prices[i+5];
    const issuedAt=newYorkTimestamp(session.replaceAll("-","")+"T080000")!;
    check(through===day(session,-2) && target.session===session && prior[4].closeAt<issuedAt &&
      issuedAt<target.openAt && Number.isFinite(logChange),"time ordering");
    if(target.close===target.open)ties++;
    return {id:fund+"/"+session,engineVersion:method,issuedAt,labelKnownAt:target.closeAt,
      features:[...priceFeatures(prior),fund==="TLT"?logChange:-logChange],up:target.close>target.open?1:0};
  });
  const a=fitPageModel(rows), b=fitPageModel(rows.map(r=>({...r,features:r.features.slice(0,3)})));
  const prevalence=a.train.reduce((s,r)=>s+r.up,0)/a.train.length;
  const forecast=a.test.map((r,i)=>{
    const p=b.test[i];
    check(r.id===p.id && r.up===p.up,"pairing");
    return {id:r.id,up:r.up,attention:predict(a.model,r.features),prices:predict(b.model,p.features),prevalence,coin:0.5};
  });
  const hits=(key:"attention"|"prices"|"prevalence")=>forecast.filter(f=>Number(f[key]>0.5)===f.up).length;
  const brier=(key:"attention"|"prices"|"prevalence"|"coin")=>forecast.reduce((s,f)=>s+(f[key]-f.up)**2,0)/forecast.length;
  const controls=(["prices","prevalence","coin"] as const).map(name=>({
    name,brier:brier(name),
    ...pairedLossEvidence(forecast.map(f=>(f[name]-f.up)**2-(f.attention-f.up)**2),method+":"+fund+":"+name,alpha),
  }));
  const positive=a.model.weights[3]>0;
  const replicationLead=positive && controls.every(c=>c.meanImprovement>0.01 && c.interval95[0]>0 && c.pValue<=alpha);
  return {fund,train:a.train.length,validation:a.validation.length,test:a.test.length,firstTest:a.test[0].issuedAt,
    lastTest:a.test.at(-1)!.issuedAt,ties,testUp:forecast.reduce((sum,r)=>sum+r.up,0),
    correct:hits("attention"),priceCorrect:hits("prices"),prevalenceCorrect:hits("prevalence"),
    brier:brier("attention"),positive,controls,replicationLead,forecastSha:digest(forecast)};
}

async function replay(seal:boolean) {
  const data=await input(false);
  const history=await prelaunchPrices(web);
  check(history.length===5 && history.every((r,i)=>r.fund===RANGE_FUNDS[i]),"five-fund control");
  const report={method,policy,panelSha:digest(data),prelaunch:history.map(p=>p.hash),alpha,
    results:history.map(p=>oneFund(data,p.fund,p.prices)),asIssued:0,promoted:false};
  await firstOrSame("result",report,seal);
  const summary=report.results.map(({fund,train,validation,test,correct,priceCorrect,prevalenceCorrect,brier,
    positive,controls,replicationLead})=>({fund,train,validation,test,correct,priceCorrect,prevalenceCorrect,
      brier:brier.toFixed(6),reference:controls.map(c=>c.brier.toFixed(6)),positive,replicationLead}));
  console.log(JSON.stringify({method,summary,asIssued:0,promoted:false},null,2));
}

if(process.argv[1] && resolve(process.argv[1])===path){
  const args=process.argv.slice(2);
  check(args.length===0 || args.length===1 && ["--seal","--collect"].includes(args[0]),"mode");
  if(args[0]==="--collect")await input(true);
  else await replay(args[0]==="--seal");
}
