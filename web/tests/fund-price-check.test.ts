import test from "node:test";
import {createHash} from "node:crypto";
import {measurement,metrics,predictors} from "../lib/consensus/fund-price-sensitivity.ts";
import assert from "node:assert/strict";
import {mkdtemp,rm,stat,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {archiveDates,archiveUrl,checkArchive} from "../lib/consensus/prelaunch-bar-history.ts";
import {confirmBasis,home,secondSource,seal} from "../lib/consensus/fund-price-inputs.ts";
import {newYorkTimestamp} from "../lib/consensus/time.ts";

const text=archiveDates.map(s=>JSON.stringify({timestamp:newYorkTimestamp(s.replaceAll("-","")+"T000000"),
  symbol:"TLT",symbol_id:11418,open:96.16,high:96.88,close:96.77,low:96.01,volume:12345,
  vwap:96.17,is_gap:false,gap_fill_method:0,trade_count:300})).join("\n");
const headers={"x-bars-remaining":"38000","x-bars-paid-remaining":"0"};
const delivery={...headers,"content-type":"application/x-ndjson","x-format":"jsonl","x-session":"exchange America/New_York 00:00",
  "x-bars-charged":"1300","x-feed":"consolidated","x-hours":"regular","x-data-through":"2026-11-02T23:00:00Z",
  "x-row-count":"1213",date:"Tue, 03 Nov 2026 11:00:00 GMT"};
const original={receivedAt:"2026-11-03T11:01:06.000Z",source:archiveUrl("TLT","raw"),headers:delivery,text,
  sha256:createHash("sha256").update(text).digest("hex")};

test("a raw request never counts as split evidence, even for identical prices",()=>{
  const d=original.receivedAt;
  const bars=checkArchive("TLT","raw",original,d);
  assert.equal(bars.length,1213);
  assert.throws(()=>checkArchive("SPY","raw",{...original,source:archiveUrl("SPY","raw")},d));
  assert.throws(()=>checkArchive("TLT","splits",original,d));
  const split={...original,source:archiveUrl("TLT","splits")};
  assert.throws(()=>checkArchive("TLT","splits",{...split,headers:{...delivery,"x-adjust":"raw"}},d));
  confirmBasis(bars,checkArchive("TLT","splits",split,d));
  assert.throws(()=>confirmBasis(bars,bars.map((b,i)=>i===0?{...b,open:b.open+.01}:b)));
  assert.throws(()=>archiveUrl("TSLA" as "TLT","raw"));
  assert.throws(()=>archiveUrl("TLT","all" as "raw"));
});

test("a free-only capture checks both balances, stores private files once and refuses to refresh an altered receipt",async t=>{
  const root=await mkdtemp(join(tmpdir(),"fund-check-"));
  const before=process.env.MARKET_HISTORY_KEY;
  t.after(async()=>{
    if(before===undefined)delete process.env.MARKET_HISTORY_KEY;
    else process.env.MARKET_HISTORY_KEY=before;
    await rm(root,{force:true,recursive:true});
  });
  process.env.MARKET_HISTORY_KEY="synthetic";
  const calls:string[]=[];
  const fetcher:typeof fetch=async url=>{
    const source=String(url);
    calls.push(source);
    if(source.includes("/fee-rules?"))return new Response("{}",{headers});
    const response=new Response(text,{headers:delivery});
    return Object.defineProperty(response,"url",{value:source});
  };
  await assert.rejects(secondSource(root,"TLT"));
  const first=await secondSource(root,"TLT",{live:true,fetcher});
  assert.equal(calls.length,4);
  assert.equal(calls[1],archiveUrl("TLT","raw"));
  assert.equal(calls[3],archiveUrl("TLT","splits"));
  assert.deepEqual(await secondSource(root,"TLT",{live:true,fetcher}),first);
  assert.deepEqual(await secondSource(root,"TLT"),first);
  await seal(root,"check",{sample:1},true);
  await assert.rejects(seal(root,"check",{sample:2},true),/different/);
  const raw=join(root,home,"TLT-raw.json");
  assert.equal((await stat(raw)).mode&0o777,0o600);
  await writeFile(raw,"{}");
  await assert.rejects(secondSource(root,"TLT",{live:true,fetcher}));
  assert.equal(calls.length,4);
});

test("a one-cent price tolerance can still hide a changed outcome or a new tie",()=>{
  const a={session:"2025-04-01",open:100,close:100.01};
  const b={...a,open:a.close,close:a.open};
  const m=measurement(a,b);
  assert.ok(m.bothWithinCent&&!m.sameSign&&!m.sameLabel);
  const tie=measurement(b,{...a,close:a.open});
  assert.ok(!tie.sameSign&&tie.sameLabel&&tie.secondTie);
  assert.throws(()=>measurement(a,{...b,session:"2025-04-02"}));
  assert.throws(()=>measurement(a,{...a,close:0}));
  assert.throws(()=>measurement(a,{...a,open:Infinity}));
});

test("probabilities use the strict-up threshold and every forecast needs a label",()=>{
  assert.equal(predictors.length,20);
  assert.equal(new Set(predictors).size,20);
  assert.deepEqual(metrics([.5,.75,.25],[0,0,1]),{hits:1,brier:(.25+.5625+.5625)/3});
  assert.throws(()=>metrics([.8],[]));
  assert.throws(()=>metrics([.8],[1,0]));
  assert.throws(()=>metrics([1.1],[0]));
  assert.throws(()=>metrics([NaN],[1]));
  assert.throws(()=>metrics([0],[-1]));
});
