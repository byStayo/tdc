import {publicDate} from "../public-normalization.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {TREASURY_YIELD_CITATION} from "./fed-market-data.ts";
import {isCurveDate} from "./treasury-real-yields.ts";
import {newYorkDate} from "./time.ts";
import type {Point,Snapshot} from "./types.ts";

const keys = ["DGS2","DGS10","DGS30"] as const;
export type NominalCurve = [string,number,number,number];

export function alignNominalYields(inputs:Record<typeof keys[number],Point[]>):NominalCurve[] {
  const dates=inputs.DGS2;
  if (!dates.length || keys.some(k=>inputs[k].length!==dates.length))
    throw Error("Incomplete Treasury maturities");
  return dates.map(({date},i)=>{
    if(publicDate(date)!==date || i>0&&date<=dates[i-1].date)
      throw Error("Invalid Treasury calendar");
    const levels=keys.map(k=>{
      const p=inputs[k][i],cent=Math.round(p.value*100);
      if(p.date!==date || !Number.isFinite(p.value) || Math.abs(cent)>10_000 || p.value!==cent/100)
        throw Error("Unmatched maturity or yield precision");
      return cent;
    });
    return [date,levels[0],levels[1],levels[2]];
  });
}

/** Exactly 80 consecutive changes, the two periods never overlap. */
export function measureYieldMovement(rows:NominalCurve[]){
  if(rows.length!==81) throw Error("Need the full 81-observation curve history");
  let recent=0,earlier=0;
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    if(r.length!==4 || publicDate(r[0])!==r[0] || i>0 && rows[i-1][0]>=r[0] ||
       ![r[1],r[2],r[3]].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=10_000))
      throw Error("Misaligned or non-integral Treasury levels");
    if(i===0)continue;
    const p=rows[i-1],s=(r[1]-p[1])**2+(r[2]-p[2])**2+(r[3]-p[3])**2;
    if(i<=60)earlier+=s;
    else recent+=s;
  }
  if(!recent || !earlier)throw Error("No rate variation in a required period");
  const recentBp=Math.sqrt(recent/60), priorBp=Math.sqrt(earlier/180);
  return {from:rows[0][0],through:rows[80][0],recentFrom:rows[60][0],recentBp,priorBp,
    logRatio:Math.log(recentBp/priorBp),tenChange:rows[80][2]-rows[79][2]};
}

const canonical=(s:string)=>Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s;
const back=(d:string)=>new Date(Date.parse(d)-86_400_000).toISOString().slice(0,10);

// An issued calculation uses only one nominal delivery. Never fill an absent
// Treasury observation with a value pulled after publication.
export function issuedYieldMovement(snapshot:Pick<Snapshot,"issuedAt"|"cutoff"|"signals">) {
  const {issuedAt,cutoff,signals}=snapshot;
  if(!canonical(issuedAt)||!canonical(cutoff)||issuedAt<cutoff) throw Error("Invalid Treasury issue time");
  const target=newYorkDate(cutoff);
  const clock=exchangeSession(target);
  if(!clock || issuedAt>=clock.openAt || newYorkDate(issuedAt)!==target)
    throw Error("Expected a same-morning Treasury reading");
  const data=keys.map(k=>{
    const matches=signals.filter(s=>s.id==="fred-"+k);
    if(matches.length!==1||matches[0].status!=="available"||matches[0].family!=="rates"||matches[0].unit!=="%")
      throw Error("Missing Treasury observation");
    return matches[0];
  });
  const stamp=data[0].source;
  const primary=stamp.url===TREASURY_YIELD_CITATION &&
    stamp.name==="U.S. Department of the Treasury · Daily Treasury Par Yield Curve Rates";
  const alternate=stamp.url==="https://www.federalreserve.gov/releases/h15/" &&
    stamp.name==="Federal Reserve Board · H.15 Selected Interest Rates";
  if(!primary&&!alternate) throw Error("Unsupported nominal curve");
  if(!stamp.sha256 || !/^[a-f0-9]{64}$/.test(stamp.sha256) || !canonical(stamp.retrievedAt) ||
     stamp.retrievedAt>cutoff || data.some(s=>s.source.sha256!==stamp.sha256 ||
       s.source.url!==stamp.url || s.source.name!==stamp.name || s.source.retrievedAt!==stamp.retrievedAt ||
       s.source.observedAt!==stamp.observedAt || s.source.observedAt!==s.series.at(-1)?.date))
    throw Error("Unmatched original Treasury deliveries");
  const aligned=alignNominalYields({DGS2:data[0].series,DGS10:data[1].series,DGS30:data[2].series}).slice(-81);
  let d=back(target);
  for(let i=80;i>=0;i--){
    while(!isCurveDate(d))d=back(d);
    if(!aligned[i] || aligned[i][0]!==d)throw Error("Incomplete Treasury observations for this issue");
    d=back(d);
  }
  return {...measureYieldMovement(aligned),retrievedAt:stamp.retrievedAt,source:stamp.url};
}
