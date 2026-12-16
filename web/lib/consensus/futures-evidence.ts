import { isDeepStrictEqual } from "node:util";
import { publicDate } from "../public-normalization.ts";
import { STUDY_CONTRACTS, STUDY_ETFS } from "./cftc-release-clocks.ts";
import { publishedAtNewCadence, shorterReportPair, twiceWeekly } from "./cftc-cadence.ts";
import { validateCftcProvenance } from "./cftc-provenance.ts";
import { originalInstant } from "./public-original-receipt.ts";
import type { Signal } from "./types.ts";

export type FuturesPrint = {date:string;sha256:string;retrievedAt:string};
export type FuturesShare = FuturesPrint & {netBps:number[]};
export type FuturesAccounts = {previous:FuturesShare;current:FuturesShare};
const day=86_400_000;
export const asBps=(percent:number)=>Math.round(percent*100)||0;
const exact=(obj:object,keys:string[])=>!!obj&&typeof obj==="object"&&!Array.isArray(obj)&&
  isDeepStrictEqual(Object.keys(obj).sort(),keys.sort());

/** The printed document is a supplement to five asset-manager series. It
 * cannot stand in for a missing native position, add a vote or change scope. */
export function futuresSignals(signals:Signal[],cutoff:string,checkScope=true){
  if(!originalInstant(cutoff))throw Error("Bad futures cutoff");
  const rows=STUDY_ETFS.map(fund=>{
    const code=STUDY_CONTRACTS[fund];
    const find=(group:"asset"|"leveraged")=>{
      const matches=signals.filter(s=>s.id==="cftc-"+code+"-"+group);
      if(matches.length!==1)throw Error("No single CFTC series for "+code);
      const s=matches[0],src=s.source;
      const scope=fund==="TLT"?["TLT"]:["MARKET",fund];
      if(s.family!=="institutions"||s.status!=="available"||s.unit!=="% OI"||
          s.staleAfterDays!==14||s.series.length<2||s.series.length>300||s.failureKind||s.collectionNote||
          (checkScope&&!isDeepStrictEqual(s.instruments,scope))||!["weekly",twiceWeekly].includes(src.frequency)||
          src.name!=="CFTC · TFF futures only"||src.attribution!=="US Commodity Futures Trading Commission"||
          !src.sha256||!/^[\da-f]{64}$/.test(src.sha256)||!originalInstant(src.releasedAt)||
          !originalInstant(src.vintageAt)||!originalInstant(src.retrievedAt)||src.retrievedAt>cutoff)
        throw Error("Incomplete futures source for "+code);
      validateCftcProvenance(s);
      return s;
    };
    const asset=find("asset"),leveraged=find("leveraged");
    if(!isDeepStrictEqual(asset.source,leveraged.source))throw Error("Different CFTC versions");
    return {fund,code,asset,leveraged};
  });
  const reference=rows[0].asset;
  const [previous,current]=reference.series.slice(-2).map(x=>x.date);
  const days=(Date.parse(current)-Date.parse(previous))/day;
  const receivedAt=reference.source.retrievedAt,sourceHash=reference.source.sha256!;
  const shorter = reference.source.frequency === twiceWeekly;
  if(publicDate(previous)!==previous||publicDate(current)!==current||
      (shorter ? !shorterReportPair(previous,current) : shorterReportPair(previous,current)||days<5||days>9)||
      rows.some(({asset})=>asset.source.frequency!==reference.source.frequency||
        (shorter&&!publishedAtNewCadence(current,asset.source.releasedAt)))||
      rows.some(({asset,leveraged})=>asset.source.retrievedAt!==receivedAt||asset.source.sha256!==sourceHash||
        [asset,leveraged].some(s=>s.series.at(-1)!.date!==current||s.series.at(-2)!.date!==previous||
          s.series.slice(-2).some(x=>!Number.isFinite(x.value)||Math.abs(x.value)>100))))
    throw Error("CFTC weeks or deliveries disagree");
  return {rows,previous,current,receivedAt,sourceHash};
}

export function validateFuturesAccounts(signals:Signal[],cutoff:string) {
  const supplied=signals.filter(s=>s.futuresAccounts!==undefined);
  if(!supplied.length)return;
  if(supplied.length!==STUDY_ETFS.length)throw Error("Expected all five futures comparisons");
  const source=futuresSignals(signals,cutoff);
  const identity=new Map<string,string>();
  for (const {asset,leveraged} of source.rows) {
    const data=asset.futuresAccounts;
    if(!data||!exact(data,["previous","current"]))throw Error("Invalid futures comparison");
    if(data.previous?.sha256===data.current?.sha256)throw Error("Repeated original report");
    for(const when of ["previous","current"] as const){
      const part=data[when],i=when==="current"?-1:-2;
      if(!part||!exact(part,["date","retrievedAt","sha256","netBps"])||part.date!==source[when]||
        typeof part.sha256!=="string"||!/^[\da-f]{64}$/.test(part.sha256)||!originalInstant(part.retrievedAt)||
        part.retrievedAt<source.receivedAt||part.retrievedAt>cutoff)
        throw Error("Invalid dated positions receipt");
      const key=part.sha256+"-"+part.retrievedAt;
      if(identity.has(when)&&identity.get(when)!==key)throw Error("Different printed reports across funds");
      identity.set(when,key);
      const values=part.netBps;
      if(!Array.isArray(values)||values.length!==5||Array.from(values).some(v=>!Number.isInteger(v)||Math.abs(v)>10000)||
          Math.abs(values.reduce((a,b)=>a+b,0))>2||values[1]!==asBps(asset.series.at(i)!.value)||
          values[2]!==asBps(leveraged.series.at(i)!.value))
        throw Error("Unbalanced or conflicting position shares");
    }
  }
}

/** Source clocks and content hashes are still checked at release. A second
 * download or unrelated contract edit alone has no editorial effect. */
export function accountObservations(source:FuturesAccounts|undefined){
  if(source)return [source.previous,source.current].map(({date,netBps})=>({date,netBps}));
}
