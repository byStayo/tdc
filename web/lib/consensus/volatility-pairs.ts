/** Compare the three US equity volatility tenors from two providers.
 * This review does not use exchange website materials or issue signals. */
import { crc32 } from "node:zlib";
import { unzipSync } from "fflate";
import { exchangeSession, exchangeSessions, trailingExchangeSessions } from "./exchange-calendar.ts";
import { latestFirstRateSession } from "./firstrate.ts";

export const tenors = ["VIX", "VIX9D", "VIX3M"] as const;
export type Tenor = typeof tenors[number];
type Close = { date: string; close: number };
export type Reading = { index: Tenor; feed: "FirstRate" | "Market History"; rows: Close[] };
export const exactTime=(at:string)=>Number.isFinite(Date.parse(at)) && new Date(at).toISOString()===at;

function dailyMember(index:Tenor, body:Buffer) {
  // The documented daily file is the first member. Decode no intraday files.
  const name=index+"_1day_sample.csv";
  if (body.length<64 || body.length>500_000 || body.readUInt32LE()!==0x04034b50 ||
      (body.readUInt16LE(6)&9)!==0 || body.readUInt16LE(26)!==name.length ||
      body.subarray(30,30+name.length).toString("utf8")!==name)
    throw Error("Unrecognised FirstRate index ZIP");
  let count=0, hits=0;
  const extracted=unzipSync(body,{filter:entry=>{
    if(++count>8 || entry.originalSize>2_000_000) throw Error("Unexpected FirstRate sample size");
    if(entry.name!==name)return false;
    if(++hits!==1 || entry.originalSize>4096 || entry.originalSize!==body.readUInt32LE(22) ||
       entry.size!==body.readUInt32LE(18))throw Error("Unexpected daily index member");
    return true;
  }});
  if(!Object.hasOwn(extracted,name) || hits!==1 || crc32(extracted[name])!==body.readUInt32LE(14))
    throw Error("Daily index checksum mismatch");
  return new TextDecoder("utf8",{fatal:true}).decode(extracted[name]);
}

export function firstRateCloses(index:Tenor,body:Buffer,modified:string,received:string):Close[] {
  const [header,...lines]=dailyMember(index,body).replace(/\r?\n$/,"").split(/\r?\n/);
  if(!exactTime(modified)||!exactTime(received)||modified>received||
    header!=="timestamp,open,high,low,close"||lines.length<7||lines.length>14)
    throw Error("FirstRate index sample clock, size or columns changed");
  const rows=lines.map(line=>{
    const [date,...fields]=line.split(",");
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||fields.length!==4||
       fields.some(f=>!/^\d{1,5}(?:\.\d{1,8})?$/.test(f)||Number(f)<=0))
      throw Error("Invalid FirstRate daily observation");
    const [open,high,low,close]=fields.map(Number);
    const clock=exchangeSession(date);
    if(!clock||clock.closeAt>=modified||high<Math.max(open,close)||low>Math.min(open,close))
      throw Error("Unfinished or inconsistent FirstRate index day");
    return {date,close};
  });
  const expected=exchangeSessions(rows[0].date,rows.at(-1)!.date);
  if(expected.length!==rows.length||rows.some((r,i)=>r.date!==expected[i]))
    throw Error("FirstRate sample has skipped or repeated trading dates");
  return rows;
}

export function volatilityPairs(all:Reading[],asOf:string) {
  if(!exactTime(asOf))throw Error("Invalid index comparison time");
  const target=latestFirstRateSession(asOf);
  const from=new Date(Date.parse(target)-100*86_400_000).toISOString().slice(0,10);
  const dates=trailingExchangeSessions(from,target).slice(-61);
  if(dates.length!==61)throw Error("Insufficient reviewed sessions for the comparison");
  const joint=new Set(dates);
  const rows=tenors.map(index=>{
    const book={"FirstRate":new Map<string,number>(),"Market History":new Map<string,number>()};
    const changed=new Set<string>();
    for(const entry of all){
      if(entry.index!==index)continue;
      const series=book[entry.feed];
      for(const {date,close} of entry.rows){
        if(date>target||!Number.isFinite(close)||close<=0)throw Error("Invalid or unfinished index reading");
        if(date<dates[0])continue;
        if(series.has(date)&&series.get(date)!==close)changed.add(date);
        series.set(date,close);
      }
    }
    const fr=book.FirstRate,mh=book["Market History"];
    const conflicts:string[]=[], matched:string[]=[];
    for(const day of dates) {
      const both=fr.has(day)&&mh.has(day);
      if(changed.has(day)||(both&&fr.get(day)!==mh.get(day)))conflicts.push(day);
      else if(both){matched.push(day);continue;}
      joint.delete(day);
    }
    const states=dates.map(day=>conflicts.includes(day)?"review" as const:matched.includes(day)?"match" as const:
      fr.has(day)?"first" as const:mh.has(day)?"history" as const:"missing" as const);
    return {index,states,firstRate:dates.findLast(d=>fr.has(d))??null,marketHistory:dates.findLast(d=>mh.has(d))??null,
      paired:matched.length,missing:dates.length-matched.length-conflicts.length,conflicts};
  });
  const status=rows.some(r=>r.conflicts.length)?"conflict":joint.size===61?"paired":"collecting";
  return {asOf,target,status,dates,rows,matched:rows.reduce((n,r)=>n+r.paired,0),joint:joint.size,
    through:dates.findLast(d=>joint.has(d))??null};
}
export type VolatilityPairs=ReturnType<typeof volatilityPairs>;
