/** A disclosure can be used only after its actual financial statement arrived.
 * Keep company details in the private reconstruction. The panel contains only
 * counts, decision times and a digest of the members of each window. */
import {createHash} from "node:crypto";
import {lstat,readFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {gunzipSync} from "node:zlib";
import {extendedResearchSession,extendedResearchSessions} from "../lib/consensus/extended-research-calendar.ts";
import {isFullKibotSession} from "../lib/consensus/kibot.ts";
import {newYorkTimestamp} from "../lib/consensus/time.ts";
import {digest} from "../lib/consensus/history.ts";

export const web=resolve(fileURLToPath(import.meta.url),"../..");
export const method="earnings-surprise-v1";
export const directory=join(web,".consensus/private-research",method);
export const policy="616ef907f1ce1e44e4fb6431d541d070dd62531dc5aff2e3b714a565c0ae21f6";
export const archives="40893f6e919935a6eef5d315754d6c2a4e56f6749f6821a9577c6fa471c1a5ad";
const calendar=extendedResearchSessions("2022-01-03","2026-10-01");
export const full=calendar.filter(day=>{
  const s=extendedResearchSession(day);
  return s && isFullKibotSession(s.openAt,s.closeAt);
});
const ordinary=new Set(full);
const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
export function check(value:unknown,why:string):asserts value {
  if(!value) throw Error("Earnings and sales: "+why);
}

export type Pair=[cik:string,statement:string,filed:string,end:string,year:number,quarter:string,
  profit:number,sales:number,priorSales:number,announcement:string,announced:string];
type Change = {cik:string;statement:string;filed:string;earlier:string;profit:number;sales:number};
const stamp=(v:string)=>/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const between=(a:string,b:string)=>(Date.parse(a)-Date.parse(b))/86_400_000;
const accession=/^\d{10}-\d\d-\d{6}$/;
function add<T>(map:Map<string,T[]>,key:string,value:T){
  if(!map.has(key)) map.set(key,[]);
  map.get(key)!.push(value);
}

export function earningsChanges(pairs:Pair[]){
  const groups=new Map<string,Pair[]>(),used=new Set<string>();
  for(const r of pairs){
    check(Array.isArray(r)&&r.length===11,"record length");
    const [cik,doc,filed,end,year,quarter,profit,sales,prior,notice,announced]=r;
    check([cik,doc,filed,end,quarter,notice,announced].every(v=>typeof v==="string") &&
      /^\d{10}$/.test(cik)&&accession.test(notice)&&accession.test(doc)&&doc!==notice &&
      !used.has(notice) && [announced,filed,end].every(stamp) && "2020-10-01"<=announced && filed<="2026-09-30" &&
      between(announced,end)>=1 && between(announced,end)<=90 && between(filed,announced)>=0 && between(filed,announced)<=30 &&
      /^Q[1-3]$/.test(quarter) && [year,profit,sales,prior].every(Number.isSafeInteger) && sales>0 && prior>0,
      "unsafe amounts, time or identity");
    used.add(notice);
    add(groups,cik+"/"+doc,r);
  }
  // All the announcement links for one statement precede it. A duplicate
  // link cannot count twice and an ambiguity cannot be decided by file order.
  const periods=new Map<string,Pair[]>();
  let conflicts=0;
  for(const linked of groups.values()){
    const row=linked[0];
    if(linked.some(r=>r.slice(0,9).some((v,i)=>row[i]!==v))){conflicts++;continue;}
    add(periods,[row[0],row[4],row[5]].join("/"),row);
  }
  const rows:Change[]=[];
  for(const current of periods.values()){
    for(const r of current){
      const [cik,statement,filed,end,year,quarter,profit,sales,expected]=r;
      // Earlier periods only. A later restatement cannot erase a prior window.
      if(current.filter(x=>x[2]<=filed).length!==1) continue;
      const prior=(periods.get([cik,year-1,quarter].join("/"))??[]).filter(x=>x[2]<end);
      if(prior.length!==1 || ![364,365,366].includes(between(end,prior[0][3])) || expected!==prior[0][7]) continue;
      rows.push({cik,statement,filed,earlier:prior[0][1],profit:Math.sign(profit-prior[0][6]),sales:Math.sign(sales-expected)});
    }
  }
  rows.sort((a,b)=>a.filed.localeCompare(b.filed)||a.cik.localeCompare(b.cik)||a.statement.localeCompare(b.statement));
  return {links:pairs.length,statements:groups.size,conflicts,rows};
}

export function earningsWindow(events:Change[]){
  const firms=new Map<string,Change[]>();
  for(const item of events) add(firms,item.cik,item);
  const selected=[...firms.values()].filter(items=>items.length===1).map(v=>v[0]);
  if(selected.length<3) return null;
  return {firms:selected.length,profit:selected.reduce((n,r)=>n+r.profit,0),
    sales:selected.reduce((n,r)=>n+r.sales,0),members:digest(selected)};
}

export function earningsPanel(pairs:Pair[]){
  const {links,statements,conflicts,rows:changes}=earningsChanges(pairs);
  const byDay=new Map<string,Change[]>();
  for(const event of changes) add(byDay,event.filed,event);
  const reasons={lookback:0,short:0,thin:0};
  const rows=[];
  for(const [i,target] of calendar.entries()){
    if(i<5 || target<full[5]) {reasons.lookback++;continue;}
    if(!ordinary.has(target)){reasons.short++;continue;}
    const dates=calendar.slice(i-5,i);
    const summary=earningsWindow(dates.flatMap(date=>byDay.get(date)??[]));
    if(!summary){reasons.thin++;continue;}
    const at=newYorkTimestamp(target.replaceAll("-","")+"T080000");
    check(at && dates.at(-1)!<target,"clock");
    rows.push({target,at,from:dates[0],through:dates[4],...summary});
  }
  check(rows.length+reasons.lookback+reasons.short+reasons.thin===calendar.length,"calendar");
  return {method,policy,archives,links,statements,conflicts,compared:changes.length,changes:digest(changes),reasons,rows};
}

export async function readPairs(){
  check(hash(await readFile(join(web,"docs/EARNINGS_GROWTH_STUDY.md")))===policy,"policy changed");
  const file=join(directory,"candidates.json.gz"),stat=await lstat(file);
  check(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid?.() && !(stat.mode&0o077) &&
    stat.size>0 && stat.size<=8_000_000,"private source");
  const bytes=gunzipSync(await readFile(file),{maxOutputLength:12_000_000});
  check(hash(bytes)==="99f50d3441ce2a05ba10deed5238fd82d3ea4590795ec2e689a51cc654d068f8","private statement extract differs");
  return JSON.parse(bytes.toString("utf8")) as Pair[];
}
