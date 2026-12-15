import {effectiveStatus} from "./engines/v2.ts";
import {morningWindow} from "./morning-tape.ts";
import {priorHourWindow,HOUR_PREFIX} from "./prior-hours.ts";
import {RANGE_FUNDS,rangeInstant,type RangeFund} from "./regular-session-range.ts";
import type {Instrument,Snapshot} from "./types.ts";

type EarlierHour={fund:RangeFund;up:number;down:number;retrievedAt:string;sha256:string};
export type PreviousMorning={edition:string;issuedAt:string;confirmedAt:string;archiveHash:string;
  session:string;hours:EarlierHour[]};
type View=Pick<Snapshot,"cutoff"|"issuedAt"|"signals"|"previousMorning">;
const hash=(hex:string)=>typeof hex==="string"&&/^[0-9a-f]{64}$/.test(hex);
const score=(n:number):1|0|-1=>n>0?1:n<0?-1:0;
const id=(fund:Instrument)=>"previous-opening-"+fund;

// Never substitute an earlier window for a current but ambiguous measurement.
export function missingMorning(s:Pick<View,"signals"|"cutoff">,fund:RangeFund) {
  const ids=["mh-session-premarket-"+fund,"firstrate-premarket-"+fund,HOUR_PREFIX+"before-"+fund];
  return !s.signals.some(r=>ids.includes(r.id)&&r.status==="available"&&effectiveStatus(r,s.cutoff)!=="stale");
}

export function validatePreviousMorning(s:View) {
  const record=s.previousMorning;
  if(record===undefined)return;
  const day=priorHourWindow(s.cutoff);
  const prior=record&&morningWindow(record.issuedAt);
  if(!record||!day||!prior||!rangeInstant(s.issuedAt)||s.issuedAt<s.cutoff||s.issuedAt>=day.expires||
    Object.keys(record).sort().join()!=="archiveHash,confirmedAt,edition,hours,issuedAt,session"||
    prior.session!==day.session||record.session!==day.session||!hash(record.archiveHash)||
    record.edition!==record.issuedAt.replace(/[:.]/g,"-")||record.issuedAt<prior.earliest||
    !rangeInstant(record.confirmedAt)||record.confirmedAt<record.issuedAt||
    record.confirmedAt>=prior.opensAt||record.confirmedAt>s.cutoff||
    !Array.isArray(record.hours)||!record.hours.length||record.hours.length>RANGE_FUNDS.length)
    throw Error("Invalid previous morning witness");
  let last=-1;
  const proofs=new Set<string>();
  for(const row of record.hours){
    if(!row||Object.keys(row).sort().join()!=="down,fund,retrievedAt,sha256,up"||
      RANGE_FUNDS.indexOf(row.fund)<=last||!missingMorning(s,row.fund)||
      !Number.isSafeInteger(row.up)||!Number.isSafeInteger(row.down)||row.up<0||row.down<0||Object.is(row.up,-0)||Object.is(row.down,-0)||
      row.up+row.down>3||!hash(row.sha256)||proofs.has(row.sha256)||
      !rangeInstant(row.retrievedAt)||row.retrievedAt<prior.earliest||row.retrievedAt>record.issuedAt)
      throw Error("Unavailable or conflicting prior chart");
    last=RANGE_FUNDS.indexOf(row.fund);
    proofs.add(row.sha256);
  }
}

export const previousCitation=(record:PreviousMorning,fund:Instrument)=>({
  id:id(fund),title:(fund==="MARKET"?"SPY, QQQ, IWM and DIA":fund)+" · 4 to 7 a.m. ET on "+record.session,
  observed:morningWindow(record.issuedAt)!.observedAt,
  url:"https://thedailyconsensus.com/consensus/"+record.edition+".json",
  attribution:"The Daily Consensus · original calculation from SentiSense charts"
});
export function previousReading(s:View,fund:Instrument,at?:string) {
  if(!s.previousMorning)return null;
  validatePreviousMorning(s);
  if(at&&(!rangeInstant(at)||at>priorHourWindow(s.cutoff)!.expires))return null;
  const record=s.previousMorning,market=fund==="MARKET";
  const selected=record.hours.filter(r=>market?r.fund!=="TLT":r.fund===fund);
  if(selected.length!==(market?4:1))return null;
  const tally=selected.map(r=>score(r.up-r.down));
  const n=tally.reduce<number>((a,v)=>a+v,0);
  const reason="From 4 to 7 a.m. ET on "+record.session+", "+
    (market?tally.filter(v=>v>0).length+" equity funds had more rising hours and "+
      tally.filter(v=>v<0).length+" had more falling hours.":
      selected[0].up+" of three hours rose and "+selected[0].down+" fell.")+
    " This uses the previous morning’s published hourly changes, rounded to whole basis points. Later premarket trading is excluded.";
  const sources=[previousCitation(record,fund)];
  return {rule:"previous-morning-hours",kind:"observed",score:score(n),reason,sources} as const;
}
