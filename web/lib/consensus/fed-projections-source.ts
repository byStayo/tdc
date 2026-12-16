import {createHash} from "node:crypto";
import {readdir} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {fomcEvents} from "./calendars.ts";
import {publicText,type Fetcher} from "./public-source.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {
  FED_PROJECTIONS,dotMedian,projectionCalendar,projectionDocument,projectionSignal,releaseTime,validateProjections,
  type Projections,
} from "./fed-projections.ts";
import type {Signal} from "./types.ts";

type Original=Awaited<ReturnType<typeof publicText>> & {url:string};
type Packet={version:1; calendar:Original; previous:Original; current:Original};
const dir=(root:string)=>join(root,".consensus/private-fed-projections/v1");
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const months=["January","February","March","April","May","June","July","August","September","October","November","December"];
const labels=["Change in real GDP","Unemployment rate","PCE inflation","Core PCE inflation","Federal funds rate"];
const plain=(s:string)=>s.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi,"")
  .replace(/<[^>]+>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/\s+/g," ").trim();
const month=(day:string)=>months[Number(day.slice(5,7))-1];
function check(ok:unknown,part:string):asserts ok {
  if(!ok) throw Error("Unverified FOMC projection · "+part);
}
function document(d:Original,url:string,cutoff:string) {
  check(Object.keys(d).sort().join()==="retrievedAt,sha256,text,url" && d.url===url &&
    rangeInstant(d.retrievedAt) && d.retrievedAt<=cutoff && d.retrievedAt<=new Date().toISOString() &&
    typeof d.text==="string" && Buffer.byteLength(d.text)<600_000 && hash(d.text)===d.sha256,"original document");
}
export function projectionDates(calendar:Original,cutoff:string) {
  document(calendar,projectionCalendar,cutoff);
  const start=new Date(Date.parse(calendar.retrievedAt)-224*86400000).toISOString();
  const dates=fomcEvents(calendar.text,start,350).filter(e=>e.title==="FOMC meeting concludes · economic projections").map(e=>e.at);
  const next=dates.findIndex(d=>releaseTime(d)!>calendar.retrievedAt);
  check(next>=2,"upcoming projection date");
  const trio=dates.slice(next-2,next+1);
  for(const day of trio.slice(0,2)) {
    const href=projectionDocument(day).split(".gov")[1];
    check(calendar.text.split('href="'+href+'"').length===2,"calendar link for "+day);
  }
  return trio;
}

function rows(table:string) {
  return [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(row=>
    [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>plain(m[1])));
}
function tenths(s:string) {
  check(/^-?\d{1,2}\.\d$/.test(s),"published precision");
  return Number(s.replace(".",""));
}
function readRateDots(t:string[][],years:string[],target:string) {
  check(isDeepStrictEqual(t[0],["Midpoint of target range or target level (Percent)",...years]),"rate columns");
  const index=t[0].indexOf(target);
  const dots:Projections["dots"]=[];
  let prior:number|undefined;
  for (const row of t.slice(1)) {
    check(row.length===t[0].length && /^\d{1,2}\.\d{3}$/.test(row[0]) &&
      /^(?:[1-9]|1\d)?$/.test(row[index]),"individual projections");
    const rate=Number(row[0].replace(".",""));
    check(prior===undefined || prior-rate===125,"dot grid");
    prior=rate;
    if(row[index]) dots.push([rate,Number(row[index])]);
  }
  return dots;
}

// Figure 1 repeats all four macro medians. Figure 2 gives the individual
// funds rate projections, so the rate can be recomputed independently.
export function readProjections(html:string,day:string,target:number) {
  const y=day.slice(0,4),m=month(day);
  const zone=releaseTime(day)?.slice(11,13)==="18"?"EDT":"EST";
  const release="For release at 2:00 p.m., "+zone+", "+m+" "+Number(day.slice(8))+", "+y;
  const section=html.slice(html.indexOf("For release at 2:00"));
  check(section.startsWith(release+"</p>") && section.includes("<h4>Summary of Economic Projections</h4>") &&
    section.includes("appropriate monetary policy, "+m+" "+y+"</h4>"),"release date");
  const tables=[...section.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)].slice(0,6);
  check(tables.length===6 && tables.every((t,i)=>t[0].startsWith('<table aria-labelledby="'+
    (i===0?"xt1 xt1p1b":i===5?"xt6 xt6p1b":"xt2 xt"+(i+1)+"p1 xt"+(i+1)+'p1b')+'"')),"figure order");
  const t=rows(tables[0][0]);
  check(t.length===13 && isDeepStrictEqual(t[0],["Variable","Median","Central Tendency","Range"]) &&
    t[10].length===1 && t[10][0]==="Memo: Projected appropriate policy path","summary headings");
  const years=Array.from({length:Number(day.slice(5,7))>=9?4:3},(_,i)=>String(Number(y)+i));
  years.push("Longer run");
  const j=years.indexOf(String(target))+1;
  check(j>=1 && isDeepStrictEqual(t[1],[...years,...years,...years]),"same year across columns");
  const priorMonth=months[(Number(day.slice(5,7))+8)%12];
  const earlier:number[]=[],current:number[]=[];
  for (const [i,label] of labels.entries()) {
    const k=i===4?11:2+2*i;
    check(t[k][0]===label && t[k+1][0]===priorMonth+" projection" &&
      [t[k],t[k+1]].every(r=>r.length===t[1].length+1),label+" paired rows");
    current.push(tenths(t[k][j]));
    earlier.push(tenths(t[k+1][j]));
    if(i===4)continue;
    const table=tables[i+1],headline=plain(section.slice(table.index!-185,table.index));
    check(headline.endsWith(label+" Percent"),label+" figure");
    const f=rows(table[0]);
    const column=f[0].indexOf(String(target));
    check(f.length===7 && column>0 && column===f[0].lastIndexOf(String(target)) &&
      f.every(r=>r.length===f[0].length) && f[4][0]==="Median" &&
      f[4][column]===t[k][j],label+" figure median");
  }
  const dots=readRateDots(rows(tables[5][0]),years,String(target));
  check(dotMedian(dots)===current[4],"dot median");
  const values=dots.flatMap(([rate,n])=>Array<number>(n).fill(rate));
  const tenth=(rate:number)=>(Math.round(rate/100)/10).toFixed(1);
  function span(trim:number) {
    const high=tenth(values[trim]),low=tenth(values[values.length-1-trim]);
    return low===high ? low : low+"–"+high;
  }
  check(section.includes("The central tendency excludes the three highest and three lowest projections") &&
    t[11][j+years.length]===span(3) && t[11][j+2*years.length]===span(0),"rate ranges");
  const [gdp,unemployment,pce,core,funds]=current;
  return {earlier,current,levels:{date:day,gdp,unemployment,pce,core,funds,dots}};
}

export function replayProjections(packet:Packet,cutoff:string) {
  check(rangeInstant(cutoff) && packet.version===1 &&
    Object.keys(packet).sort().join()==="calendar,current,previous,version","packet");
  const {calendar,previous,current}=packet;
  const [before,day,nextDate]=projectionDates(calendar,cutoff);
  for (const [i,report] of [previous,current].entries()) {
    document(report,projectionDocument(i?day:before),cutoff);
    check(report.retrievedAt>=releaseTime(i?day:before)!,"retrieved before release");
  }
  const target=Number(day.slice(0,4))+1;
  const a=readProjections(previous.text,before,target);
  const b=readProjections(current.text,day,target);
  check(isDeepStrictEqual(a.current,b.earlier),"earlier publication against new table");
  const retrievedAt=[calendar,previous,current].map(d=>d.retrievedAt).sort().at(-1)!;
  return projectionSignal({previous:a.levels,current:b.levels,nextDate,target},retrievedAt,hash(JSON.stringify(packet)),cutoff);
}

export async function loadProjections(root:string,cutoff:string):Promise<Signal|null> {
  const names=await readdir(dir(root)).catch((e:NodeJS.ErrnoException)=>{
    if(e.code==="ENOENT")return [] as string[];
    throw e;
  });
  const date=names.filter(n=>/^\d{4}-\d\d-\d\d\.json$/.test(n)).map(n=>n.slice(0,10))
    .filter(d=>releaseTime(d) && releaseTime(d)!<=cutoff).sort().at(-1);
  if(!date)return null;
  const stored=await readResearchReceipt<{packet:Packet;sha256:string}>(join(dir(root),date+".json"));
  check(stored && stored.sha256===hash(JSON.stringify(stored.packet)),"saved receipt");
  // Verify a sealed packet as it arrived, even on the first run after its
  // expiry. Do not mistake an expired receipt for a broken original.
  const {calendar,previous,current}=stored.packet;
  const captured=[calendar,previous,current].map(r=>r.retrievedAt).sort().at(-1)!;
  check(rangeInstant(cutoff) && captured<=cutoff,"saved meeting after cutoff");
  const signal=replayProjections(stored.packet,captured);
  check(signal.source.observedAt===date,"saved meeting");
  return cutoff<releaseTime(signal.fedProjections!.nextDate)! ? signal:null;
}

export async function collectProjections(root:string,fetcher:Fetcher=fetch) {
  const prior=await loadProjections(root,new Date().toISOString());
  if(prior)return prior;
  const get=async(url:string)=>({url,...await publicText(url,fetcher)});
  const calendar=await get(projectionCalendar);
  const [a,b]=projectionDates(calendar,calendar.retrievedAt);
  const previous=await get(projectionDocument(a));
  const current=await get(projectionDocument(b));
  const packet:Packet={version:1,calendar,previous,current};
  const signal=replayProjections(packet,new Date().toISOString());
  const receipt={packet,sha256:signal.source.sha256};
  await durableDirectory(dir(root),0o700);
  await durableJSON(join(dir(root),b+".json"),receipt,true);
  check(isDeepStrictEqual(signal,await loadProjections(root,new Date().toISOString())),"saved projections");
  return signal;
}

export async function verifyProjectionOriginals(root:string,signals:Signal[],cutoff:string) {
  validateProjections(signals,cutoff);
  const s=signals.find(s=>s.id===FED_PROJECTIONS);
  if(s && !isDeepStrictEqual(s,await loadProjections(root,cutoff)))
    throw Error("Federal Reserve projection originals differ");
}
