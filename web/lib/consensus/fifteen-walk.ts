/** Retrospective only. There is deliberately no model export or decision adapter. */
import { isDeepStrictEqual } from "node:util";
import { allChannels } from "../../scripts/fifteen-calendar.ts";
import { brierScore, fitLogisticModel, predict, type TrainingRow } from "./learning.ts";
import { boundary } from "./prelaunch-domestic-prices.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";

export const origins = [125, 150, 175, 200, 225, 250] as const;
export const width = 25;
const grid = [0.01, 0.1, 1, 10] as const;
const indexes = allChannels.map((_,i) => i);
export const projections = [
  {id:"joint", columns:indexes}, {id:"twelve", columns:indexes.slice(0,12)},
  {id:"macro", columns:indexes.slice(0,3)},
  {id:"noCftc", columns:indexes.filter(i=>!["institutions","options"].includes(allChannels[i]))},
  ...allChannels.map((id,i)=>({id:"only-"+id,columns:[i]})),
  ...allChannels.map((id,i)=>({id:"omit-"+id,columns:indexes.filter(j=>i!==j)})),
];
const mean=(xs:number[])=>xs.reduce((n,x)=>n+x,0)/xs.length;
type Feature=Pick<TrainingRow,"id"|"engineVersion"|"features"|"issuedAt">;
export type WalkCohort={fund:RangeFund;data:TrainingRow[];ties:string[]};
export type FoldFit={id:string;penalty:number;losses:number[];forecasts:number[]};
export type Origin=typeof origins[number];
export type WalkFold={start:Origin;first:string;last:string;fitEnds:string;selectStarts:string;
  selectEnds:string;fits:FoldFit[];prevalence:number;equal:number[];votes:number[]};
export type WalkPanel={fund:RangeFund;folds:WalkFold[];days:string[];up:number[];ties:string[]};
const instant=(s:string)=>Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s;

export function validateWalk(group:WalkCohort[]) {
  if (!isDeepStrictEqual(group.map(g=>g.fund),RANGE_FUNDS) || allChannels.length!==15 ||
      new Set(allChannels).size!==15 || new Set(projections.map(p=>p.id)).size!==34 ||
      allChannels.join()!=="rates,liquidity,fx,technicals,international,institutions,options,events,news,capital,retail,earnings,premarket,analysts,social")
    throw Error("Unexpected list of funds or predictors");
  const ref=group[0].data;
  for (const {fund,data,ties} of group) {
    if (data.length!==275 || new Set(data.map(row=>row.id)).size!==275 ||
        new Set(ties).size!==ties.length || ties.some(d=>!data.some(r=>r.id===fund+":"+d && r.up===0)))
      throw Error("Missing, duplicate or unpaired forecast date");
    data.forEach((row,i)=>{
      const day=row.issuedAt.slice(0,10);
      if (!instant(row.issuedAt) || !instant(row.labelKnownAt) || row.engineVersion!==ref[0].engineVersion ||
          !row.engineVersion || row.issuedAt!==ref[i].issuedAt || row.labelKnownAt!==ref[i].labelKnownAt ||
          row.id!==fund+":"+day || row.labelKnownAt.slice(0,10)!==day ||
          row.labelKnownAt>=boundary || row.labelKnownAt<=row.issuedAt ||
          (i && data[i-1].labelKnownAt>=row.issuedAt) || ![0,1].includes(row.up) ||
          row.features.length!==15 || !Array.from(row.features).every(Number.isFinite))
        throw Error("Unverified clock, label or feature on historical row");
    });
    const first=data.slice(0,origins[0]-width);
    if (new Set(first.map(r=>r.up)).size!==2 ||
        indexes.some(i=>new Set(first.map(row=>row.features[i])).size<2))
      throw Error("Initial training sample is constant");
  }
}

/** No outcome crosses this function's projection boundary. */
export function withoutLabels(data:TrainingRow[]):Feature[] {
  return data.map(({id,issuedAt,engineVersion,features})=>({id,issuedAt,engineVersion,features}));
}

export function forecastBlock(history:TrainingRow[],next:Feature[],start:Origin):WalkFold {
  if (!origins.includes(start) || history.length!==start || next.length!==width ||
      next.some((r,i)=>"up" in r || "labelKnownAt" in r || !instant(r.issuedAt) ||
        r.engineVersion!==history[0].engineVersion || (i && r.issuedAt<=next[i-1].issuedAt) ||
        r.features.length!==15 || !Array.from(r.features).every(Number.isFinite)) ||
      history.some((r,i)=>r.labelKnownAt>=(history[i+1]??next[0]).issuedAt || r.issuedAt>=r.labelKnownAt))
    throw Error("Historical label overlap or invalid forecast block");
  const fitEnd=start-width;
  const fits=projections.map(({id,columns})=>{
    const vector=(row:Feature)=>columns.map(i=>row.features[i]);
    const known=history.map(row=>({...row,features:vector(row)}));
    const train=known.slice(0,fitEnd), selected=known.slice(fitEnd);
    const losses=grid.map(penalty=>{
      const model=fitLogisticModel(train,penalty);
      return brierScore(selected,r=>predict(model,r.features));
    });
    if (!losses.every(Number.isFinite)) throw Error("Invalid validation loss");
    const penalty=grid[losses.indexOf(Math.min(...losses))];
    const model=fitLogisticModel(known,penalty);
    const forecasts=next.map(row=>predict(model,vector(row)));
    if (!forecasts.every(p=>p>=0 && p<=1)) throw Error("Invalid probability");
    return {id,penalty,losses,forecasts};
  });
  const singles=fits.filter(f=>f.id.startsWith("only-"));
  if(singles.length!==15) throw Error("Incomplete single-family fits");
  const equal=next.map((_,i)=>mean(singles.map(f=>f.forecasts[i])));
  const votes=next.map((_,i)=>singles.filter(f=>f.forecasts[i]>.5).length);
  return {start,first:next[0].issuedAt,last:next.at(-1)!.issuedAt,fitEnds:history[fitEnd-1].labelKnownAt,
    selectStarts:history[fitEnd].issuedAt,selectEnds:history.at(-1)!.labelKnownAt,
    fits,prevalence:mean(history.map(r=>r.up)),equal,votes};
}

export function replayWalk({fund,data,ties}:WalkCohort):WalkPanel {
  const folds=origins.map(start=>forecastBlock(data.slice(0,start),withoutLabels(data.slice(start,start+width)),start));
  const rows=data.slice(origins[0]),days=rows.map(r=>r.issuedAt.slice(0,10));
  return {fund,folds,days,up:rows.map(r=>r.up),ties:ties.filter(d=>days.includes(d))};
}
