// Independent replay of the private Python screen. All originals and prices
// must be present on disk. This command never fetches or publishes data.
import { createHash } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
import { extendedResearchSessions, extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";
import { collectResearchPrices } from "../lib/consensus/research-price-capture.ts";
import { newYorkDate } from "../lib/consensus/time.ts";

const web = fileURLToPath(new URL("../", import.meta.url));
const location = join(web, ".consensus/private-research/tdcc-weekly-v1");
const control = join(web, ".consensus/private-technical-momentum");
const mappings = [["SPY","00646"], ["QQQ","00662"], ["DIA","00668"], ["TLT","00679B"]] as const;
type Fund = typeof mappings[number][0];
type Reference = {instrument: Fund; raw: string[]; splitOnly: string[]};
type Forecast = {session:string; prior:string; availableAfter:string; week:string; directions:Record<Fund,number>};
type Triple = [string,string,string];
type Cell = {lower:number; gain:number};
type Row = {fund:string; hits:number; calls:number; up:number; replicationLead:boolean; tests: Record<string, Cell>};
const hash = (data:Buffer) => createHash("sha256").update(data).digest("hex");
function expect(ok: boolean, issue: string) {
  if (!ok) throw Error("Check TDCC " + issue);
}
async function bytes(path: string) {
  const stat = await lstat(path);
  expect(stat.isFile() && !(stat.mode & 0o077) && stat.size > 0 && stat.size <= 4_000_000, "private file");
  return readFile(path);
}
async function pinned<T>(file:string, digest:string) {
  const data = await bytes(file);
  expect(hash(data) === digest, "original seal");
  return JSON.parse(data.toString()) as T;
}
async function unpack(day:string, pin:string, direct=false) {
  const prefix = (direct ? "official-" : "") + day;
  const meta = JSON.parse((await bytes(join(location,prefix+".json"))).toString());
  const source = direct ? "https://opendata.tdcc.com.tw/getOD.ashx?id=1-5" :
    "https://raw.githubusercontent.com/wirelessr/tdcc-opendata-archive/"+pin+"/snapshots/2026/"+day+".csv";
  const data = gunzipSync(await bytes(join(location,prefix+".csv.gz")), {maxOutputLength:4_000_000});
  expect(meta.url === source && hash(data) === meta.sha256, "source digest");
  return {data,meta};
}
const calendar = extendedResearchSessions("2022-01-03","2026-11-02");
const release = (d:string) => new Date(d + "T12:00:00Z");
const iso = (t:number) => new Date(t).toISOString().slice(0,10);
async function reconstruct() {
  const files = await readFile(join(web,"scripts/tdcc-releases.json"));
  expect(hash(files) === "40d7316abaf6b1951f62c099f21097b3402cf21e36aecf2f819589c30cbc348d","release list");
  const spec = "e6a7b3ba938d157b76eb610975516484621a743ba61a1d72be1b799204b9a47f";
  expect(hash(await readFile(join(web,"docs/TDCC_HOLDERS_STUDY.md"))) === spec,"specification");
  const list = JSON.parse(files.toString()) as {weeks:Triple[];anchor:Triple};
  const {data,meta} = await unpack(list.anchor[0],list.anchor[2]);
  const official = await unpack(list.anchor[0],"",true);
  expect(data.equals(official.data),"December origin");
  const counts: Record<string,number>[] = [];
  const sources = [];
  const entries: Forecast[] = [];
  for (const [i,[day,stamp,pin]] of list.weeks.entries()) {
    const raw = await unpack(day,pin);
    const body = raw.data.toString("utf8").split(/\r?\n/);
    const holders:Record<string,number> = {};
    for (const [ticker,id] of mappings) {
      const prefix = day.replaceAll("-","") + "," + id.padEnd(6) + ",";
      const series = body.filter(s=>s.startsWith(prefix)).map(line=>line.split(",").slice(2).map(Number));
      expect(series.length === 17 && series.every(([tier],j)=>tier===j+1),"tier order or identifier");
      const [n,units] = series.slice(0,15).reduce(([a,b],[,x,y])=>[a+x,b+y],[0,0]);
      expect(n===series[16][1] && units===series[15][2]+series[16][2] && n>0,"correction and total");
      holders[ticker]=n;
    }
    sources.push({day,archivedAt:stamp,source:raw.meta,holders});
    counts.push(holders);
    if(i<2) continue;
    const date = release(day);
    const friday = iso(+date + (5-date.getUTCDay())*86400000);
    const availableAfter = [friday,...list.weeks.slice(i-2,i+1).map(w=>newYorkDate(w[1]))].sort().at(-1)!;
    const j = calendar.findIndex(d=>d>availableAfter);
    expect(j>0 && [calendar[j-1],calendar[j]].every(d=>{
      const s = extendedResearchSession(d)!;
      return Date.parse(s.closeAt)-Date.parse(s.openAt)===23400000;
    }), "entry window");
    const directions = Object.fromEntries(mappings.map(([ticker])=>{
      const [a,b,c] = counts.slice(-3).map(z=>z[ticker]);
      return [ticker, Math.sign((c-b)/b - (b-a)/a)];
    })) as Record<Fund,number>;
    entries.push({week:day,availableAfter,session:calendar[j],prior:calendar[j-1],directions});
  }
  const inputs = "3696d0ae579f8a5ec2111369082dea025edc22ee6b1b0ab2d7166925ac7da3f4";
  const stored = await pinned(join(location,"inputs.json"),inputs);
  expect(isDeepStrictEqual(stored,{anchor:{copy:meta,official:official.meta},entries,sources,excluded:[],
    pins:hash(files),version:"tdcc-holder-acceleration-v1",spec}),"reconstructed inputs");
  return {spec,inputs,entries};
}

const pricePin = "a84932843678688d749936b1952c41f215ca19c1cb8af751e194e54cdcfb4b65";
async function controls(f:Fund, files:Reference[]) {
  const proof = files.find(p=>p.instrument===f)!;
  const blocks = await collectResearchPrices(control,f,calendar,{cachedOnly:true});
  const adjusted = await collectResearchPrices(control,f,calendar,{cachedOnly:true,splitAdjusted:true});
  expect(isDeepStrictEqual(blocks.map(b=>b.sha256),proof.raw) &&
    isDeepStrictEqual(adjusted.map(b=>b.sha256),proof.splitOnly) &&
    blocks.every((b,i)=>isDeepStrictEqual(b.sessions,adjusted[i].sessions)),"price receipts");
  const days = new Map(blocks.flatMap(b=>b.sessions.map(s=>[s.session,Math.sign(s.close-s.open)] as const)));
  expect(days.size===1213,"regular-session count");
  return (day:string)=>{
    const value = days.get(day);
    if (value===undefined) throw Error("Missing research session");
    return value;
  };
}

function resample(sample:number[], expected:Cell) {
  const average = (rows:number[]) => rows.reduce((a,b)=>a+b,0)/rows.length;
  const means = [];
  let x = 20261214;
  for(let i=0;i<10000;i++){
    const picked:number[]=[];
    while(picked.length<sample.length){
      x^=x<<13; x^=x>>>17; x^=x<<5;
      const start = Math.floor(sample.length*(x>>>0)/4294967296);
      for(let offset=0;offset<4 && picked.length<sample.length;offset++) picked.push(sample[(start+offset)%sample.length]);
    }
    means.push(average(picked));
  }
  means.sort((a,b)=>a-b);
  expect(Math.abs(means[33]-expected.lower)<1e-12 && Math.abs(average(sample)-expected.gain)<1e-12,"Brier gain or bound");
}
async function run() {
  const {spec,inputs,entries} = await reconstruct();
  const file = await pinned<{before:string;cohorts:Reference[]}>(join(control,
    "prelaunch-technical-momentum-volatility-v1.json"),pricePin);
  expect(file.before==="2026-11-03T06:28:30.460Z" && entries.length===25,"launch boundary");
  const report = await pinned<{prices:string;spec:string;inputs:string;dates:number;results:Row[];productionCredit:number}>(
    join(location,"comparison.json"),"712fadda569ea5063ffd00c16b9ec791a4603e380f08d593fd0f3a90d60fed46");
  expect(report.prices===pricePin && report.spec===spec && report.inputs===inputs && report.results.length===5 &&
    report.productionCredit===0 && report.dates===entries.length,"result structure");
  const pooled = entries.map(()=>[0,0,0]);
  const totals = [0,0,0];
  for (const [i,id] of ([...mappings.map(([s])=>s),"combined"] as const).entries()) {
    const row = report.results[i];
    expect(id===row.fund,"instrument identity");
    let losses = pooled, [hits,calls,up]=totals;
    if (id !== "combined") {
      const observed = await controls(id,file.cohorts);
      hits = calls = up = 0;
      losses=entries.map(({session,prior,directions},j)=>{
        const y=Number(observed(session)>0), guess=directions[id];
        up+=y;
        if (guess!==0) {calls++; hits+=Number((guess>0)===!!y);}
        const loss = (v:number) => (0.5 + v/20 - y)**2;
        return [0,1,observed(prior)].map((v,k)=>{
          const gain=loss(v)-loss(guess);
          pooled[j][k]+=gain/4;
          return gain;
        });
      });
      totals[0]+=hits; totals[1]+=calls; totals[2]+=up;
    }
    expect(row.hits===hits && row.calls===calls && row.up===up,"direction totals");
    ["even","up","previous"].forEach((key,j)=>resample(losses.map(s=>s[j]),row.tests[key]));
    expect(row.replicationLead === Object.values(row.tests).every(c=>c.gain>0.01 && c.lower>0),"decision");
  }
  console.log("Verified 27 weekly originals, 25 common dates, 100 comparisons and 15 joint resampling checks. No public output.");
}
await run();
