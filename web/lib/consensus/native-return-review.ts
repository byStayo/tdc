/** Separate owner-only price check. There is no network or outcome fallback. */
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {monthDates} from "./etfiq-return-review.ts";
import {RANGE_FUNDS, type RangeFund} from "./regular-session-range.ts";

type Gap={day:string;field:"open"|"close"};
type Clear={fund:RangeFund;exDates:string[];errorBp:number[];withoutCashBp:number[];matched:boolean[];
  sameSign:boolean[];sameRounded:boolean;cashNearer:null|boolean};
type Conflict={fund:RangeFund; conflicts:Gap[]};
export type NativeMonth={missing:string[];checks:(Clear|Conflict)[]};
const requireOne=(ok:boolean)=>{if(!ok)throw Error("Check native comparison evidence");};
const validBp=(v:number)=>Number.isFinite(v)&&v>=0&&v<=1e6;
const bool=(v:boolean)=>typeof v==="boolean";
const uniqueDates=(v:string[],days:string[])=>Array.isArray(v)&&v.every((d,i)=>days.includes(d)&&(!i||d>v[i-1]));

export function nativeResult(text:string, day:string, reference:string):NativeMonth {
  const data=JSON.parse(text), days=monthDates(day);
  requireOne(data.method==="private-split-cash-month-v1"&&data.reference===reference&&data.through===day&&
    uniqueDates(data.missing,days)&&Array.isArray(data.checks)&&data.checks.length===(data.missing.length?0:5));
  const checks=(data.checks as (Clear|Conflict)[]).map((row,i)=>{
    const fund=RANGE_FUNDS[i];
    requireOne(fund===row.fund);
    if("conflicts" in row) {
      const list=row.conflicts;
      requireOne(Array.isArray(list)&&list.length>0&&list.length<=days.length*2&&
        list.every(g=>days.includes(g.day)&&(g.field==="open"||g.field==="close"))&&
        new Set(list.map(g=>g.day+g.field)).size===list.length);
      return {fund,conflicts:list.map(({day,field})=>({day,field}))};
    }
    const {exDates,errorBp,withoutCashBp,matched,sameSign,sameRounded,cashNearer}=row;
    requireOne(uniqueDates(exDates,days.slice(1))&&
      [errorBp,withoutCashBp].every(v=>Array.isArray(v)&&v.length===3&&v.every(validBp))&&
      [matched,sameSign].every(v=>Array.isArray(v)&&v.length===3&&v.every(bool))&&
      matched.every((v,j)=>v===(errorBp[j]===0))&&bool(sameRounded)&&
      (exDates.length?typeof cashNearer==="boolean":cashNearer===null&&errorBp.every((v,j)=>v===withoutCashBp[j])));
    return {fund,exDates,errorBp,withoutCashBp,matched,sameSign,sameRounded,cashNearer};
  });
  return {missing:data.missing,checks};
}

export async function nativeMonth(root:string,day:string,reference:string,at:string){
  const {stdout}=await promisify(execFile)("python3",["-B","scripts/verify-native-returns.py",
    day,at,reference,...monthDates(day)],{cwd:root,timeout:20_000,maxBuffer:32_768});
  return nativeResult(stdout,day,reference);
}

export function renderNativeMonth(r:NativeMonth|"review"|undefined) {
  if(!r)return "";
  if(r==="review")return "<p>Check the saved Kibot and issuer documents before comparing the second price series.</p>";
  if(r.missing.length)return "<p>The separate Kibot check needs saved closing inputs for "+r.missing.join(", ")+".</p>";
  const clear=r.checks.filter((v):v is Clear=>!("conflicts" in v));
  const match=clear.filter(v=>v.matched[0]).length;
  const same=clear.filter(v=>v.sameRounded).length;
  const rows=r.checks.map(v=>{
    const heading=`<th scope="row">${v.fund}</th>`;
    if("conflicts" in v)return `<tr>${heading}<td colspan="3">Raw and split files disagree on ${v.conflicts.map(g=>g.day+" "+g.field).join(", ")}</td></tr>`;
    return `<tr>${heading}<td>${v.exDates.length}</td><td>${v.withoutCashBp[0].toFixed(2)}</td><td>${v.errorBp[0].toFixed(2)}</td></tr>`;
  }).join("");
  return `<details id="native-month"><summary>Kibot cross-check · ${clear.length} of 5 funds compared</summary>
    <p>Using a separate price series and the same issuer payments, ${match} of ${clear.length} monthly returns passed the 0.005 basis point test. ${same} agreed when rounded to one decimal place in percent.</p>
    <table><caption>Gap from ETFIQ in basis points · Kibot regular closes</caption>
    <thead><tr><th scope="col">ETF</th><th scope="col">Ex-dates</th><th scope="col">No cash</th><th scope="col">With cash</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p>This comparison cannot supply missing prices or confirm an opening trade.</p></details>`;
}
