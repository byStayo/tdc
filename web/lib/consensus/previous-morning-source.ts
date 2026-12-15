import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {digest} from "./history.ts";
import {verifyMatchedHours} from "./matched-hour-source.ts";
import {validateMatchedHours} from "./matched-hour.ts";
import {priorHourWindow} from "./prior-hours.ts";
import {RANGE_FUNDS} from "./regular-session-range.ts";
import {readWitnessedOpening} from "./weekly-target-source.ts";
import {missingMorning,validatePreviousMorning,type PreviousMorning} from "./previous-morning.ts";
import type {HistoryEntry,Snapshot} from "./types.ts";

type View=Pick<Snapshot,"signals"|"issuedAt"|"cutoff">;
export function fromWitnessedHours(view:View,previous:Snapshot,confirmedAt:string):PreviousMorning|undefined{
  const window=priorHourWindow(view.cutoff);
  if(!window||!previous.preopenHours)return;
  validateMatchedHours(previous);
  const hours:PreviousMorning["hours"]=[];
  for(const row of previous.preopenHours){
    if(!missingMorning(view,row.fund)||row.movesBp.some(m=>m===null))continue;
    const {fund,retrievedAt,sha256}=row;
    hours.push({fund,retrievedAt,sha256,up:row.movesBp.filter(m=>m!==null&&m>0).length,
      down:row.movesBp.filter(m=>m!==null&&m<0).length});
  }
  if(!hours.length)return;
  const record={edition:previous.id,issuedAt:previous.issuedAt,confirmedAt,archiveHash:digest(previous),
    session:window.session,hours};
  validatePreviousMorning({...view,previousMorning:record});
  return record;
}

export async function previousMorningEvidence(root:string,view:View){
  const window=priorHourWindow(view.cutoff);
  if(!window||!RANGE_FUNDS.some(fund=>missingMorning(view,fund)))return;
  const index:HistoryEntry[]=JSON.parse(await readFile(join(root,"public/consensus/index.json"),"utf8"));
  const earlier=await readWitnessedOpening(root,index,window.session,view.cutoff);
  if(!earlier.snapshot.preopenHours)return;
  await verifyMatchedHours(root,earlier.snapshot);
  return fromWitnessedHours(view,earlier.snapshot,earlier.confirmedAt);
}

export async function attachPreviousMorning(root:string,s:Snapshot):Promise<Snapshot>{
  const next={...s};
  delete next.previousMorning;
  try {
    const value=await previousMorningEvidence(root,next);
    if(value)next.previousMorning=value;
  }catch{console.error("No verified hourly comparison from the previous opening.");}
  return next;
}
export async function verifyPreviousMorning(root:string,s:Snapshot){
  validatePreviousMorning(s);
  if(s.previousMorning&&!isDeepStrictEqual(s.previousMorning,await previousMorningEvidence(root,s)))
    throw Error("Prior morning differs from its original witnessed issue");
}
