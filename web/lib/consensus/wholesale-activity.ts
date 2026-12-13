import { isDeepStrictEqual } from "node:util";
import { INSTRUMENTS, type Signal, type Snapshot } from "./types.ts";
import { missingSignals } from "./registry.ts";
import { newYorkDate } from "./time.ts";
import { rangeInstant } from "./regular-session-range.ts";

export const WHOLESALE_ID="hrtf-market-orders";
export const WHOLESALE_URL="https://public.s3.com/rule605/hrtf/";
const gap="off-exchange";
const funds=INSTRUMENTS.filter(i=>i!=="MARKET");
export type WholesaleActivity={
  method:"hrtf-market-orders-v1";
  prior:string;session:string;retrievedAt:string;sha256:string;priorRows:number;rows:number;
  changes:Record<typeof funds[number],number>;
};
function monthEnd(date:string, lag:number) {
  const d=new Date(date);
  return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1-lag,0)).toISOString().slice(0,10);
}

export function eligibleMonths(cutoff:string) {
  if (!rangeInstant(cutoff)) throw Error("Unknown execution report cutoff");
  const day=newYorkDate(cutoff);
  return [monthEnd(day,1),monthEnd(day,2)];
}

export function wholesaleSignal(input:WholesaleActivity, cutoff:string):Signal {
  const {session,prior,changes,sha256,retrievedAt,priorRows,rows}=input;
  if (input.method!=="hrtf-market-orders-v1" || !eligibleMonths(cutoff).includes(session) ||
      prior!==monthEnd(session,1) || prior<"2026-08-31" ||
      !rangeInstant(retrievedAt) || retrievedAt>cutoff || newYorkDate(retrievedAt)<=session ||
      !/^[a-f0-9]{64}$/.test(sha256) || ![priorRows,rows].every(x=>Number.isSafeInteger(x)&&x>=40&&x<=120) ||
      !changes || Object.keys(changes).length!==funds.length ||
      !funds.every(f=>Number.isSafeInteger(changes[f]) && Math.abs(changes[f])<=10000))
    throw Error("Invalid Rule 605 market-order comparison");
  const ordered=funds.map(f=>changes[f]).sort((a,b)=>a-b);
  const positive=ordered.filter(x=>x>0).length, negative=ordered.filter(x=>x<0).length;
  const label=(day:string)=>new Date(day).toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
  const count=(n:number)=>["none","one ETF","two ETFs","three ETFs","four ETFs","all five ETFs"][n];
  const flat=funds.length-positive-negative;
  const distribution=[positive && "rose for "+count(positive), negative && "fell for "+count(negative),
    flat && "was unchanged for "+count(flat)].filter(Boolean) as string[];
  const summary="From "+label(prior)+" to "+label(session)+", the share of market-order volume that HRTF executed itself "+
    new Intl.ListFormat("en-US").format(distribution)+".";
  return {
    id:WHOLESALE_ID,family:"institutions",title:"Off-exchange market orders · HRTF",shortLabel:"Wholesale executions",
    instruments:[...INSTRUMENTS],directionalInstruments:[],status:"available",staleAfterDays:64,
    unit:"pp",summary,series:[{date:session,value:ordered[2]/100}],
    metrics:[...funds.map(label=>({label,date:session,value:changes[label]/100,unit:"pp"})),
      {label:"Current market-order groups",date:session,value:rows,unit:"groups"},
      {label:"Prior market-order groups",date:prior,value:priorRows,unit:"groups"}],
    methodology:"For each ETF, divide shares executed by HRT Financial’s wholesale market maker by shares executed there or elsewhere on the same covered market orders. Combine all lot sizes and order values. Report the monthly change in percentage points and the median change across the five funds. Cross-check totals by time to execution and price improvement.",
    limitation:"These figures cover one wholesaler’s regular market orders. They exclude stop and limit orders, cancellations and unfilled shares. They cannot establish market-wide volume, trade direction or the identity of investors.",
    source:{name:"HRT Financial · SEC Rule 605 reports",url:WHOLESALE_URL,
      observedAt:session,retrievedAt,sha256,releasedAt:null,frequency:"monthly",
      attribution:"The Daily Consensus calculations from HRTF’s public Rule 605(a)(1) execution disclosures.",
      usage:"Original monthly comparisons only. Raw regulatory files remain with the publisher."},
    scores:{daily:null,weekly:null,monthly:null},
  };
}

export function validateWholesale(signals:Signal[],cutoff:string) {
  const matches=signals.filter(s=>s.id===WHOLESALE_ID);
  if (!matches.length) return;
  const s=matches[0], [current,previous]=s.metrics.slice(5);
  if (matches.length!==1 || signals.some(r=>r.id===gap) || !current || !previous ||
      !s.source.observedAt || !s.source.sha256) throw Error("Missing or overlapping wholesale evidence");
  const changes=Object.fromEntries(funds.map((f,i)=>[f,Math.round(s.metrics[i].value*100)])) as WholesaleActivity["changes"];
  const reconstructed=wholesaleSignal({method:"hrtf-market-orders-v1",prior:previous.date,
    session:s.source.observedAt,retrievedAt:s.source.retrievedAt,sha256:s.source.sha256,
    priorRows:previous.value,rows:current.value,changes},cutoff);
  if (!isDeepStrictEqual(s,reconstructed)) throw Error("Wholesale activity differs from its five-fund calculation");
}

export function replaceWholesale(snapshot:Snapshot,sample:Signal|null) {
  if (sample && sample.id!==WHOLESALE_ID) throw Error("Unrecognized execution source");
  const signals=snapshot.signals.filter(s=>s.id!==gap && s.id!==WHOLESALE_ID);
  const errors=snapshot.collectionErrors.filter(e=>!e.startsWith(gap+":")&&!e.startsWith(WHOLESALE_ID+":"));
  const record=sample ?? missingSignals(snapshot.cutoff).find(s=>s.id===gap)!;
  signals.push(record);
  if (!sample) errors.push(gap+": "+record.instruments.join(", ")+". "+record.summary);
  validateWholesale(signals,snapshot.cutoff);
  return {...snapshot,signals,collectionErrors:errors};
}
