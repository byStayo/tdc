import {isDeepStrictEqual} from "node:util";
import {isMove,moveCheck,moveSignal,validateMoves,type OptionDay} from "./etf-move-check.ts";
import {OCC_VOLUME_SYMBOLS as funds} from "./occ-volume.ts";
import {profileId} from "./option-profile.ts";
import {verifyOptionOriginals,type OptionEvidence} from "./option-profile-source.ts";
import {CHART_PREFIX} from "./regular-chart-labels.ts";
import {verifyRegularChartOriginals,type ChartEvidence} from "./regular-chart-source.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import type {Signal,Snapshot} from "./types.ts";
import {verifyRegularComparisons,verifyTltMomentum} from "./momentum-source.ts";

export function moveRows(charts:ChartEvidence[],profiles:OptionEvidence[],cutoff:string){
  const day=priorRegularDay(cutoff);
  if(!charts.length||!profiles.length)return [];
  if(profiles.length!==funds.length)throw Error("Incomplete option comparison");
  return funds.flatMap(fund=>{
    const item=profiles.find(p=>p.signal.id===profileId(fund));
    if(!item)throw Error("Missing option evidence for "+fund);
    const c=charts.find(q=>q.signal.id===CHART_PREFIX+fund);
    if(!c)return [];
    const {fifth,series}=moveCheck(item.rows as (OptionDay & typeof item.rows[number])[],c.raw,c.cash,day);
    const checkedAt=[item.signal.source.retrievedAt,c.verifiedAt].sort().at(-1)!;
    return [moveSignal(fund,item.signal,c.signal,series,fifth,checkedAt,cutoff)];
  });
}

/** One offline verification of both legs, including all parent signals. */
export async function verifyChartAndOptionOriginals(root:string,signals:Signal[],cutoff:string,
  ranges?:Snapshot["regularSessionRanges"],returns?:Snapshot["regularComparisons"]){
  const charts=await verifyRegularChartOriginals(root,signals,cutoff);
  await verifyRegularComparisons(root,charts,cutoff,returns);
  await verifyTltMomentum(root,signals,charts,ranges,cutoff);
  const profiles=await verifyOptionOriginals(root,signals,cutoff);
  const declared=signals.filter(isMove);
  if(!declared.length)return;
  validateMoves(signals,cutoff);
  if(!isDeepStrictEqual(moveRows(charts,profiles,cutoff),declared))
    throw Error("ETF move ranges differ from the two dated original deliveries");
}
