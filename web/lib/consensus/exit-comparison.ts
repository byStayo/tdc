import {adjustETFPrices,type CashDistribution} from "./corporate-adjustment.ts";
import {exchangeSession,exchangeSessions} from "./exchange-calendar.ts";
import {SESSION_HORIZONS} from "./evaluation.ts";
import type {Horizon} from "./types.ts";

type Bar={session:string;open:number;close:number};
type Tape={raw:Bar[];splits:Bar[]};
type Print={session:string;price:number};
const eq=(a:Bar,b:Bar)=>a.open===b.open&&a.close===b.close;
const check=(value:number)=>Number.isFinite(value)&&value>0;
const bps=(x:number,y:number)=>Math.abs(x/y-1)*10000;

// The only outputs are comparative checks. A guest price, an auction print or
// agreement of two vendors cannot by itself label an archived prediction.
export function compareExit(days:string[], horizon:Horizon, native:Tape, daily:Tape,
  cash:CashDistribution[], auctions:Print[]) {
  if(!days.length||days.length!==SESSION_HORIZONS[horizon] ||
      days.join()!==exchangeSessions(days[0],days.at(-1)!).join()) throw Error("Invalid holding window");
  const exit=days.at(-1)!;
  const select=(array:Bar[])=>days.map(d=>{
    const rows=array.filter(r=>r.session===d);
    if(rows.length!==1||!check(rows[0].open)||!check(rows[0].close)) throw Error("Incomplete original prices");
    return {...exchangeSession(d)!,open:rows[0].open,close:rows[0].close};
  });
  const a=select(native.raw),b=select(daily.raw),an=select(native.splits),bn=select(daily.splits);
  const basis=a.every((v,i)=>eq(v,an[i])&&eq(b[i],bn[i]));
  const actions=cash.filter(x=>days.slice(1).includes(x.session));
  const replace=new Map<string,number>();
  for(const d of new Set([exit,...actions.map(c=>days[days.indexOf(c.session)-1])])) {
    const found=auctions.filter(r=>r.session===d);
    if(found.length!==1||!check(found[0].price)) throw Error("Missing or repeated listing execution");
    replace.set(d,found[0].price);
  }
  // For a cash distribution the preceding close sets the backward factor.
  // Ex-date entry does not receive the distribution.
  const direction=(rows:typeof a, listing:boolean)=>{
    const values=listing?rows.map(r=>({...r, close:replace.get(r.session)??r.close})):rows;
    const adjusted=adjustETFPrices(values,actions,[]);
    return Math.sign(adjusted.at(-1)!.close-adjusted[0].open);
  };
  const auction=replace.get(exit)!;
  const distances=[a,b].map(rows=>bps(rows.at(-1)!.close,auction));
  const exactExit=a.at(-1)!.close===auction&&b.at(-1)!.close===auction;
  const signs=[a,b].flatMap(rows=>[direction(rows,false),direction(rows,true)]);
  return {short:days.includes("2026-11-27"),cash:!!actions.length,basis,
    exactEntry:a[0].open===b[0].open,exactExit,
    change:!signs.every(v=>v===signs[0]),within:distances.every(d=>d<=15),
    maxHundredthsBp:Math.round(Math.max(...distances)*100)};
}
export type ExitWindow=ReturnType<typeof compareExit> & {fund:"QQQ"|"TLT";horizon:Horizon;
  entry:string;exit:string;editions:number};

export function exitCounts(rows:ExitWindow[]) {
  const count=(f:(row:ExitWindow)=>boolean)=>rows.reduce((n,row)=>n+(f(row)?row.editions:0),0);
  const changed=count(r=>r.change);
  return {windows:rows.length,forecasts:count(()=>true),short:count(r=>r.short),cash:count(r=>r.cash),
    conflictedBasis:count(r=>!r.basis),matchedOpens:count(r=>r.exactEntry),matchedCloses:count(r=>r.exactExit),
    within:count(r=>r.within),changed};
}
