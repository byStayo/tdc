import {execFile} from "node:child_process";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual,promisify} from "node:util";
import {parseAnalystRatings} from "../lib/consensus/analyst-ratings.ts";
import {sha,studyDirectory} from "../lib/consensus/confluence-inputs.ts";
import {channels} from "../lib/consensus/confluence-study.ts";
import {premarketDates} from "../lib/consensus/fifteen-premarket.ts";
import {digest} from "../lib/consensus/history.ts";
import {RANGE_FUNDS,type RangeFund} from "../lib/consensus/regular-session-range.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {FAMILIES} from "../lib/consensus/registry.ts";
import {prepareConfluence,type PreparedConfluence} from "./confluence-calendar.ts";

export const allChannels=[...channels,"premarket","analysts","social"] as const;
export const initialPanel="58373b9cb47732ff53dcc765495c25250e6465fbf80a562b9fb252105d876f02";
export const extension="451165151e9a56bf8e582415d18ffaad0a0708e484fbb5d3cbaa856a4640005b";
const extraMethod="historical-fifteen-families-v1";
const definitions="525950c9be9dc14408ff5aca3596964062933c7ec7f06e7c8e46cd607cc35a8e";
const definition12="4141776ab68e538a4b4c3de33bb7e8f0bdfe01a4d87ebb230a765ede0410fedf";
const versions=[
  "9c152145f817e007504c67c63ed08078b578f2349faa303f1406c2ac8f636f01",
  "1c5a22e3f473033e0c479c1e05b7cd8da32a1ab7813ce9beb405e33f0b4b77d7",
];
const revision="f1485ca2d83e6f770ed6d28522dde60f8071bebe";
const attentionHash="22a8977006c800b2ff8a5984a33e8aedf1385336a25db2417cb6a79856489777";
type Authors=Partial<Record<RangeFund,[number,number]>>;
type Archive={revision:string;days:Record<string,Authors>};
type Count={month:string;values:{upgrades:number;downgrades:number}};

export function analystIndex(day:string,months:Count[]) {
  const date=new Date(day+"T00:00:00Z");
  const month=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()-2,1)).toISOString().slice(0,7);
  const refs=months.filter(m=>m.month===month);
  if(refs.length!==1)throw Error("Analyst reference month missing or duplicated");
  const {upgrades:u,downgrades:d}=refs[0].values;
  if(![u,d].every(x=>Number.isSafeInteger(x)&&x>=0)||u+d===0)throw Error("Invalid rating action counts");
  return {month,value:(u-d)/(u+d)};
}
export function authorShares(author?:Authors) {
  const counts=RANGE_FUNDS.map(f=>author?.[f]);
  for(const item of counts)if(item!==undefined&&(!Array.isArray(item)||item.length!==2||item[0]<item[1]||
    !item.every(n=>Number.isSafeInteger(n)&&n>=0)))throw Error("Wrong X author totals");
  if(counts.some(item=>!item || item[1]<10))return null;
  const total=counts.reduce((n,item)=>n+item![1],0);
  return counts.map(item=>Math.log(item![1]/total));
}
async function ratings(root:string,earlier:boolean){
  const checked=await Promise.all(versions.map(async(key,i)=>{
    const path=join(root,".consensus/private-quantisnow-vintages/v1",key+".json");
    const d=await readResearchReceipt<{text:string;retrievedAt:string;sha256:string}>(path);
    if(!d||d.sha256!==key||sha(d.text)!==key||d.retrievedAt!==["2026-11-24T12:40:55.146Z","2026-12-13T15:48:30.741Z"][i])
      throw Error("Changed Quantisnow original");
    const {months}=parseAnalystRatings(d.text,d.retrievedAt);
    return months.filter(m=>!m.monthToDate&&m.month>=(earlier?"2023-11":"2024-10")&&m.month<="2026-03")
      .map(({month,values})=>({month,values}));
  }));
  if(checked[0].length!==(earlier?29:18) || !isDeepStrictEqual(checked[0],checked[1]))
    throw Error("Analyst vintages disagree");
  return checked[0];
}
async function authors(root:string){
  const task=await promisify(execFile)("python3",["-B",join(root,"scripts/collect-x-attention.py"),"--study-input"],
    {encoding:"utf8",maxBuffer:2_000_000,timeout:120_000,cwd:root});
  const x:Archive=JSON.parse(task.stdout);
  if(x.revision!==revision||digest(x.days)!==attentionHash)throw Error("Changed X cashtag archive");
  return x.days;
}
export function candidates(panel:PreparedConfluence,earlier=false) {
  const rows=panel.rows.flatMap(({day,previous,at},index)=>
    day>=(earlier?"2024-01-04":"2024-12-18") && day<="2026-05-01" ? [{day,previous,at,index}]:[]);
  if(rows.length!==(earlier?398:189) ||
    earlier&&digest(rows.map(r=>r.day))!=="f5709e056567f6c98437979cee93ae790c1a4cd57376be6191bc616873990882" || rows.some(({index,day,previous})=>index>=416||previous>=day) ||
    digest(panel.manifest)!==definition12 || digest(panel.rows)!==panel.manifest.inputs)
    throw Error("Incorrect twelve-family date screen");
  return rows;
}

// Keep the common calendar and every checked source available in one
// pass. Each caller chooses its registered calendar before loading labels.
async function readSources(root:string,earlier:boolean){
  if(sha(await readFile(join(root,"docs/FIFTEEN_STUDY.md")))!==definitions ||
      !isDeepStrictEqual([...allChannels].sort(),FAMILIES.map(f=>f.id).sort()))throw Error("Different study or registry");
  if(earlier&&sha(await readFile(join(root,"docs/FIFTEEN_EXTENSION.md")))!==extension)
    throw Error("Changed calendar extension");
  const prepared=await prepareConfluence(root);
  const retained=await readResearchReceipt<PreparedConfluence>(join(root,studyDirectory,"inputs.json"));
  if(!isDeepStrictEqual(prepared,retained))throw Error("Changed twelve-family inputs");
  const initial=candidates(prepared);
  const primary=await Promise.all(RANGE_FUNDS.map(f=>premarketDates(root,f,initial.map(r=>r.previous))));
  const monthly=await ratings(root,earlier);
  const x=await authors(root);
  const original=assemble(initial,primary,monthly,x,false);
  if(digest(original)!==initialPanel || original.rows.length!==107)throw Error("Different initial cohort");
  if(!earlier)return {prepared,panel:original,individual:null};
  const opportunities=candidates(prepared,true);
  const added=opportunities.slice(0,209);
  const combined=await Promise.all(primary.map(async p=>{
    const extra=await premarketDates(root,p.fund,added.map(r=>r.previous),true,p.pages);
    return {...p,stamps:[...p.stamps,...extra.stamps],rows:[...extra.rows,...p.rows],matches:extra.matches};
  }));
  const panel=assemble(opportunities,combined,monthly,x,true);
  if(!isDeepStrictEqual(original.rows,panel.rows.slice(-107)) ||
     !isDeepStrictEqual(original.excluded,panel.excluded.slice(-82)))throw Error("Extension changed the earlier screen");
  return {prepared,panel,individual:{opportunities,combined,monthly,x}};
}

export async function prepareFifteen(root:string,earlier=true) {
  const {prepared,panel}=await readSources(root,earlier);
  return {prepared,panel};
}

export async function independentCalendarSources(root:string) {
  const {prepared,panel,individual}=await readSources(root,true);
  if(!individual)throw Error("Missing historical fund deliveries");
  return {prepared,panel,...individual};
}

function assemble(opportunities:ReturnType<typeof candidates>,checks:Awaited<ReturnType<typeof premarketDates>>[],
  monthly:Count[],x:Archive["days"],earlier:boolean){
  const excluded:{day:string;premarket:RangeFund[];social:boolean}[]=[];
  const rows=opportunities.flatMap(({day,previous,at,index},i)=>{
    const social=authorShares(x[previous]);
    const analysts=analystIndex(day,monthly);
    const missing=checks.filter(s=>!s.rows[i]).map(s=>s.fund);
    if(missing.length||!social){
      excluded.push({day,premarket:missing,social:!social});return [];
    }
    const premarket=checks.map(s=>s.rows[i]!);
    if(premarket.some(m=>m.first.slice(0,10)!==previous || m.last>=at || m.last<=m.first || !Number.isFinite(m.value)))
      throw Error("Premarket information timing changed");
    return [{day,previous,at,index,analysts,premarket,social}];
  });
  const edges=earlier?["2024-01-03","2024-06-03","2025-05-06","2025-11","2026-03","2026-05"]:
    ["2024-12","2025-05","2025-11","2026-03","2026-05"];
  const periods=edges.slice(0,-1).map((start,i)=>rows.filter(({previous})=>previous>=start&&previous<edges[i+1]).length);
  if(periods.reduce((n,a)=>n+a,0)!==rows.length || rows.length+excluded.length!==opportunities.length)
    throw Error("Incomplete calendar counts");
  const manifest={method:earlier?extraMethod+"-extended":extraMethod,definitions,definition12,versions,revision,attentionHash,periods,
    ...(earlier?{extension,initialPanel,edgeMatches:checks.map(c=>c.matches)}:{}),
    dates:digest(rows.map(r=>r.day)),features:digest(rows),excluded:digest(excluded),eligible:rows.length,
    analystMonths:new Set(rows.map(r=>r.analysts.month)).size,
    sources:checks.map(({fund,stamps})=>({fund,stamps}))};
  return {manifest,rows,excluded};
}

export type FifteenEvidence=Awaited<ReturnType<typeof prepareFifteen>>;
