import assert from "node:assert/strict";
import {test} from "node:test";
import {strToU8,zipSync} from "fflate";
import {trailingExchangeSessions} from "../lib/consensus/exchange-calendar.ts";
import {firstRateCloses,volatilityPairs,tenors,type Reading} from "../lib/consensus/volatility-pairs.ts";

const at="2026-12-16T02:33:00.000Z";
const days=trailingExchangeSessions("2026-09-01","2026-12-15").slice(-61);
const header="timestamp,open,high,low,close";
const slice=days.slice(-13,-2);
const csv=[header,...slice.map(day=>day+",20,21.25,19,20.5")].join("\r\n")+"\r\n";
const archive=(text=csv,name="VIX_1day_sample.csv")=>Buffer.from(zipSync({
  [name]:strToU8(text),"_readme_documentation.txt":strToU8("VIX Index Historical Dataset\n"),
}));
const modified="2026-12-12T17:53:53.000Z";
test("a linked rolling sample returns only valid regular dates including the early close",()=>{
  const rows=firstRateCloses("VIX",archive(),modified,at);
  assert.equal(rows.length,11);
  assert.deepEqual(rows[0],{date:"2026-11-27",close:20.5});
  assert.equal(rows.at(-1)?.date,"2026-12-11");
});

test("reject another symbol, incomplete dates, inconsistent OHLC, stale clock and damaged ZIP",()=>{
  for(const invalid of [
    archive(csv,"VIX3M_1day_sample.csv"),
    archive(csv.replace("2026-12-01","2026-12-02")),archive(csv.replace("2026-12-01","2026-11-29")),
    archive(csv.split("\r\n").filter(d=>!d.startsWith("2026-12-02")).join("\n")),
    archive(csv.replace("21.25","19")),archive(csv.replace("20.5","20.5 earlier")),
    archive(csv.replace("close","volume")),archive("x".repeat(65_537))
  ])assert.throws(()=>firstRateCloses("VIX",invalid,modified,at));
  const broken=archive();broken[14]^=1;
  assert.throws(()=>firstRateCloses("VIX",broken,modified,at));
  for(const wrong of [at.replace("02:33","03:34"),"2026-12-11T20:59:59.000Z","12/11/26"])
    assert.throws(()=>firstRateCloses("VIX",archive(),wrong,at));
});

const sample=(feed:Reading["feed"],dates:string[])=>tenors.map((index,s)=>({
  index,feed,rows:dates.map(date=>({date,close:20+s})),
}));
test("repeated samples do not pad 11 matching days to 61, or expose a price",()=>{
  const a=sample("FirstRate",slice),b=sample("Market History",days.slice(0,-1));
  const out=volatilityPairs([...a,...a,...b],at);
  assert.equal(out.target,"2026-12-15");
  assert.equal(out.matched,33);
  assert.equal(out.joint,11);
  assert.equal(out.through,"2026-12-11");
  assert.equal(out.status,"collecting");
  assert.equal(JSON.stringify(out).includes('"close"'),false);
  assert.deepEqual(out.rows.map(r=>r.paired),[11,11,11]);
});

test("a correction within either source persists even after a previous value returns",()=>{
  const both=[...sample("FirstRate",days),...sample("Market History",days)];
  for(const feed of ["FirstRate","Market History"] as const){
    const first=sample(feed,days.slice(-1))[1];
    first.rows[0].close+=.01;
    const reviewed=volatilityPairs([...both,first,...both],at);
    assert.equal(reviewed.status,"conflict");
    assert.deepEqual(reviewed.rows[1].conflicts,["2026-12-15"]);
    assert.equal(reviewed.joint,60);
    assert.equal(reviewed.matched,182);
  }
});

test("a disagreement is distinct from a missing date and an incomplete trio never clears",()=>{
  const a=sample("FirstRate",days),b=sample("Market History",days);
  b[2].rows[0].close-=0.0001;
  a[0].rows.pop();
  const report=volatilityPairs([...a,...b],at);
  assert.equal(report.status,"conflict");
  assert.equal(report.rows[0].missing,1);
  assert.deepEqual(report.rows[2].conflicts,[days[0]]);
  assert.equal(report.rows[2].missing,0);
  assert.equal(report.joint,59);
});

test("only the latest window counts, all sessions must match, no approval is implied",()=>{
  const both=[...sample("FirstRate",days),...sample("Market History",days)];
  const good=volatilityPairs(both,at);
  assert.equal(good.status,"paired");
  assert.equal(good.matched,183);
  assert.equal(good.joint,61);
  assert.equal(good.through,days.at(-1));
  assert.equal(volatilityPairs(both,"2026-12-16T21:30:00.000Z").joint,60);
  assert.throws(()=>volatilityPairs(both,"2026-12-15T19:00:00.000Z"));
});

import {mkdtemp,readFile,readdir,rm,stat,writeFile,chmod} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {readVolatilityPairs,collectVolatilityPairs} from "../lib/consensus/volatility-pair-source.ts";

const labels={VIX:[5,"30-day"],VIX9D:[10,"9-day"],VIX3M:[8,"3-month"]} as const;
function source(options:{missing?:string;wrong?:string;charged?:boolean;revised?:boolean;sent?:string}={}){
  const requests:string[]=[];
  const fetcher=async (url:string,init?:RequestInit)=>{
    const u=new URL(url);
    assert.equal(u.protocol,"https:");
    assert.ok(["x01.frd-data.com","getmarkethistory.com"].includes(u.hostname));
    assert.equal(init?.redirect,"error");
    assert.equal(init?.credentials,"omit");
    assert(!new Headers(init?.headers).has("authorization"));
    requests.push(url);
    const symbol=tenors.findLast(t=>url.includes("/"+t)||url.endsWith("_"+t+".zip"))!;
    assert(symbol);
    if(url.includes(options.missing??"!"))throw Error("absent");
    let rep:Response;
    if(url.endsWith(".zip")){
      const data=archive(options.revised&&symbol==="VIX"?csv.replace("20.5","20.51"):csv,symbol+"_1day_sample.csv");
      rep=new Response(new Uint8Array(data),{headers:{"content-length":String(data.length),
        "content-type":"application/x-zip-compressed","last-modified":new Date(modified).toUTCString(),date:options.sent??new Date(at).toUTCString()}});
    }else{
      const [symbol_id,period]=labels[symbol];
      const last=days.at(-1)+"T00:00:00Z";
      if(url.includes("/bars/")){
        const bars=days.map(day=>JSON.stringify({symbol,symbol_id,timestamp:day+"T00:00:00Z",is_gap:false,
          gap_fill_method:0,volume:0,trade_count:0,open:20,low:19,high:21,close:20.5}));
        rep=new Response(bars.join("\n"),{headers:{"content-type":"application/x-ndjson","x-data-through":last,
          "x-preview-limit":"100","x-format":"jsonl","x-session":"UTC 00:00","x-row-count":"61",
          "x-bars-charged":options.charged?"1":"0"}});
      }else rep=Response.json({ticker:symbol,dataset:"volatility/us",contract:{asset_class:"volatility",exchange:"Cboe",
        country:"US",status:"active",name:"Volatility Index (S&P 500, "+period+")"},
        bars:{timeframes:[{timeframe:"1d",last,updated:"2026-12-16T01:05:00Z"}]}});
    }
    Object.defineProperty(rep,"url",{value:url.includes(options.wrong??"!")?url+"?other":url});
    return rep;
  };
  return {fetcher,requests};
}

test("replay both original providers, keep sparse data and preserve an adverse revision",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const root=await mkdtemp(join(tmpdir(),"tdc-pairs-"));
  try {
    assert.equal(await readVolatilityPairs(root,at),null);
    const first=source({missing:"_VIX3M.zip",wrong:"/VIX9D/1d"});
    const report=await collectVolatilityPairs(root,first.fetcher);
    assert.equal(first.requests.length,9);
    assert.deepEqual(report.failed,["VIX9D Market History","VIX3M FirstRate"]);
    assert.equal(report.joint,0);
    assert.equal(report.matched,11);
    assert.equal(report.rows[1].states.filter(x=>x==="first").length,11);
    assert.equal(report.rows[2].states.filter(x=>x==="history").length,61);
    const next=await collectVolatilityPairs(root,source().fetcher);
    assert.equal(next.added,2);
    assert.equal(next.joint,11);
    assert.equal((await collectVolatilityPairs(root,source().fetcher)).added,0);
    assert.equal(await readVolatilityPairs(root,"2026-12-16T02:32:00.000Z"),null);
    const revised=await collectVolatilityPairs(root,source({revised:true}).fetcher);
    assert.equal(revised.added,1);
    assert.deepEqual(revised.rows[0].conflicts,[slice[0]]);
    assert.equal(revised.joint,10);
    assert.equal((await readVolatilityPairs(root,at))?.status,"conflict");
    const folder=join(root,".consensus","private-paired-indices-v1");
    const files=await readdir(folder);
    assert.equal(files.length,7);
    const path=join(folder,files[0]);
    assert.equal((await stat(path)).mode&0o777,0o600);
    await chmod(path,0o644);
    await assert.rejects(readVolatilityPairs(root,at),/owner-only/);
    await chmod(path,0o600);
    const original=JSON.parse(await readFile(path,"utf8"));
    original.received="2026-12-16T02:32:00.000Z";
    await writeFile(path,JSON.stringify(original));
    await assert.rejects(readVolatilityPairs(root,at),/Invalid saved/);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("refuse charged previews, preserve FirstRate samples and never issue a paid request",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const root=await mkdtemp(join(tmpdir(),"tdc-vp-paid-"));
  try {
    const report=await collectVolatilityPairs(root,source({charged:true}).fetcher);
    assert.equal(report.added,3);
    assert.equal(report.failed.length,3);
    assert.equal(report.matched,0);
    assert.equal((await readVolatilityPairs(root,at))?.rows[0].firstRate,"2026-12-11");
    const stale=await collectVolatilityPairs(root,source({sent:"Invalid Date"}).fetcher);
    assert.deepEqual(stale.failed,["VIX FirstRate","VIX9D FirstRate","VIX3M FirstRate"]);
    assert.equal(stale.matched,33);
  } finally {await rm(root,{recursive:true,force:true});}
});
