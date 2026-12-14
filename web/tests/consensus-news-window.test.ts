import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { strToU8, zipSync } from "fflate";
import { collectNews, validateNewsWindow } from "../lib/consensus/news.ts";
import { verifyGdeltWindow } from "../lib/consensus/news-window-proof.ts";
import { directionalPanel } from "../lib/consensus/directional-panel.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const now=Date.parse("2026-12-14T00:38:08.670Z");
const stamp=(i:number)=>new Date(Date.parse("2026-12-14T00:30Z")-i*900_000).toISOString().replace(/\D/g,"").slice(0,14);
type State = "fall" | "rise" | "quiet" | "404" | "outage" | "corrupt" | "mismatch" |
  "broken" | "gap" | "wrong-day" | "missing-title" | "bad-score" | "empty" | "conflict";
function fixture(states:State[]) {
  const requests:number[]=[];
  const entries=states.map((state,i)=>{
    const key=stamp(i);
    const url="https://data.gdeltproject.org/gdeltv2/"+key+".gkg.csv.zip";
    const row=Array<string>(27).fill("");
    row[0]=key+"-1";
    row[1]=state==="wrong-day"?stamp(i+1):key;
    row[2]="1";
    row[3]="press.example";
    row[4]="https://press.example/story";
    row[7]="ECON_STOCKMARKET;";
    row[15]=[state==="bad-score"?"a":state==="rise"?2:-3,1,4,3,11,2,100].join(",");
    const title=state==="fall"?"Equities fall at the close":state==="rise"?"Stocks rise at the close":"Readers visit national parks";
    if (state!=="missing-title") row[26]="<PAGE_TITLE>"+title+"</PAGE_TITLE>";
    const text=state==="broken"?"invalid":state==="empty"?"":row.join("\t")+"\n";
    const zip=zipSync({[key+".gkg.csv"]:strToU8(text)});
    const line=zip.length+" "+(state==="mismatch"?"0".repeat(32):createHash("md5").update(zip).digest("hex"))+" "+url;
    return {url,zip,state,line};
  });
  const index=["partial",...entries.slice().reverse().flatMap(e=>e.state==="gap"?[]:e.state==="conflict"?
    [e.line,e.line.replace(/[a-f0-9]{32}/,"a".repeat(32))]:[e.line]),""].join("\n");
  const fetcher=async(url:string)=>{
    if (url.endsWith("masterfilelist.txt"))
      return new Response(index,{status:206,headers:{"content-range":`bytes 1-${index.length}/${index.length+1}`}});
    const i=entries.findIndex(row=>row.url===url);
    if(i<0) throw Error("Unknown news URL");
    requests.push(i);
    const {state,zip}=entries[i];
    if(state==="outage") return new Response(null,{status:503});
    if(state==="404") return new Response(null,{status:404});
    if(state==="corrupt") return new Response("changed");
    return new Response(new Uint8Array(zip));
  };
  return {fetcher,requests};
}

test("an empty, readable release can show the adjacent earlier sample with its own time and no score",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const root=await mkdtemp(join(tmpdir(),"tdc-gdelt-"));
  try {
    const {requests,fetcher}=fixture(["quiet","fall","rise"]);
    const {signal,pulse}=await collectNews(fetcher,root);
    assert(pulse?.lookback);
    assert.equal(signal.source.observedAt,"2026-12-14T00:15:00.000Z");
    assert.equal(signal.source.retrievedAt,new Date(now).toISOString());
    assert.equal(signal.source.observedAt,pulse.batchAt);
    assert.equal(pulse.meanTone,-3);
    assert.equal(pulse.lookback.empty[0].rowsScanned,1);
    assert.equal(pulse.lookback.empty[0].batchAt,"2026-12-14T00:30:00.000Z");
    assert.deepEqual(requests,[0,1]);
    assert.deepEqual(Object.values(signal.scores),[null,null,null]);
    const sample={signals:[signal],news:pulse,cutoff:signal.source.retrievedAt};
    const path=join(root,".consensus/private-gdelt/finance-v1",pulse.lookback.sha256+".json");
    assert.equal((await stat(path)).mode&0o777,0o600);
    await verifyGdeltWindow(root,sample);
    const changed=structuredClone(sample);
    changed.news.lookback!.empty[0].rowsScanned++;
    await assert.rejects(verifyGdeltWindow(root,changed),/original archives/);
    changed.news.lookback!.empty[0].batchAt=changed.news.batchAt;
    assert.throws(()=>validateNewsWindow(changed.news,signal),/newer GDELT/);
    const altered=structuredClone(sample);
    altered.signals[0].metrics[0].value=2;
    await assert.rejects(verifyGdeltWindow(root,altered),/original archives/);
    delete changed.news.lookback;
    assert.throws(()=>validateNewsWindow(changed.news,signal),/Missing GDELT/);
    const body=JSON.parse(await readFile(path,"utf8"));
    body.responses[0]=null;
    await writeFile(path,JSON.stringify(body));
    await assert.rejects(verifyGdeltWindow(root,sample),/Changed news evidence/);
  }finally {await rm(root,{recursive:true,force:true});}
});

test("the first match wins regardless of tone, and a print at midnight may cross the UTC date boundary",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const recent=fixture(["rise","fall"]);
  const {pulse}=await collectNews(recent.fetcher);
  assert(pulse);
  assert.equal(pulse.lookback,undefined);
  assert.deepEqual(recent.requests,[0]);
  const {fetcher,requests}=fixture(["quiet","quiet","quiet","rise","fall"]);
  const older=await collectNews(fetcher);
  assert.equal(older.pulse?.lookback?.empty.length,3);
  assert.equal(older.signal.source.observedAt,"2026-12-13T23:45:00.000Z");
  assert.deepEqual(requests,[0,1,2,3]);
  const old=structuredClone(older.signal);
  old.source.retrievedAt="2026-12-14T00:45:00.001Z";
  assert.throws(()=>validateNewsWindow(older.pulse!,old),/Invalid GDELT/);
});

test("the one-hour cap leaves four quiet files without an observation or a tone",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const {fetcher,requests}=fixture(["quiet","quiet","quiet","quiet","rise"]);
  const {pulse,signal}=await collectNews(fetcher);
  assert.equal(pulse,null);
  assert.equal(signal.status,"unavailable");
  assert.match(signal.summary,/4 verified batches/);
  assert.equal(signal.source.observedAt,null);
  assert.deepEqual(requests,[0,1,2,3]);
});

test("an absent, damaged or unverified intervening file cannot be skipped",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  for (const state of ["404","outage","corrupt","mismatch","broken","gap","missing-title","bad-score",
    "wrong-day","empty","conflict"] as const) {
    const {fetcher,requests}=fixture(["quiet",state,"rise"]);
    const {signal,pulse}=await collectNews(fetcher);
    assert.equal(pulse,null,state);
    assert.equal(signal.failureKind,"validation",state);
    assert(!requests.includes(2));
  }
});

test("a displayed earlier sample never supplies the legacy market tone comparison",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const scope:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T00-14-03-125Z.json",import.meta.url),"utf8"));
  const row=()=>directionalPanel(scope,"MARKET").find(s=>s.id==="news")!;
  assert.notEqual(row().score,null);
  const {pulse}=await collectNews(fixture(["quiet","rise"]).fetcher);
  assert(pulse?.lookback);
  scope.news!.lookback=pulse.lookback;
  assert.equal(row().score,null);
});
