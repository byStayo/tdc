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

export const ORDER_MIX_ID = "sec-market-order-size";
export const JNST_REPORTS = "https://www.janestreet.com/execution-quality-reports/";
const centers = ["HRTF","JNST"] as const;
export type OrderMix = {
  method: "sec-covered-order-size-v1";
  prior: string; session: string; retrievedAt: string; sha256: string; hrtf: string;
  groups: number;
  changes: Record<typeof centers[number], WholesaleActivity["changes"]>;
};

// Require the independent HRTF comparison for this same period. A later
// release by the other center cannot change a reviewed month or add a vote.
export function orderMixSignal(input: OrderMix, primary: Signal, cutoff: string): Signal {
  const { method, session, prior, groups, changes, sha256, hrtf, retrievedAt } = input;
  if (method !== "sec-covered-order-size-v1" || primary.id !== WHOLESALE_ID ||
      primary.status !== "available" || primary.source.observedAt !== session ||
      !eligibleMonths(cutoff).includes(session) || primary.metrics[6]?.date !== prior ||
      prior !== monthEnd(session, 1) || prior < "2026-08-31" ||
      typeof hrtf !== "string" || !/^[0-9a-f]{64}$/.test(hrtf) || hrtf !== primary.source.sha256 ||
      !rangeInstant(retrievedAt) || retrievedAt < primary.source.retrievedAt || retrievedAt > cutoff ||
      typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256) || sha256 === hrtf ||
      !Number.isSafeInteger(groups) || groups < 35 || groups > 70 ||
      !changes || Object.keys(changes).length !== centers.length || !centers.every(center => {
        const data = changes[center];
        return data && Object.keys(data).length === funds.length &&
          funds.every(f => Number.isSafeInteger(data[f]) && Math.abs(data[f]) <= 10_000);
      })) throw Error("Mismatched order sizes or market-center months");

  const both = (sign: number) => funds.filter(f => centers.every(c => Math.sign(changes[c][f]) === sign)).length;
  const rose = both(1), fell = both(-1);
  const label = (count: number) => count + (count === 1 ? " ETF" : " ETFs");
  const compared = rose || fell ? [(rose ? "rose for " + label(rose) : ""), (fell ? "fell for " + label(fell) : "")]
    .filter(Boolean).join(" and ") + " at both firms" : "showed no common increase or decrease";
  return {
    id: ORDER_MIX_ID, family: "institutions", title: "Smaller market orders at HRT Financial and Jane Street",
    shortLabel: "Order sizes", instruments: [...INSTRUMENTS], directionalInstruments: [],
    status: "available", staleAfterDays: 64, unit: "ETFs",
    summary: "The share of covered orders worth $250 to under $1,000 " + compared + " from the previous month.",
    series: [{date:session, value:rose}],
    metrics: [...centers.flatMap(center => funds.map(f => ({
      label: center + " " + f, date:session, value: changes[center][f] / 100, unit:"pp"
    }))), { label:"Matched groups per report", date:session, value:groups, unit:"groups" }],
    methodology: "For each fund and firm, divide the number of plain market orders worth $250 to under $1,000 by those worth at least $250. Match odd and round lots across both firms and months. Exclude fractional lots. Compare the monthly shares in percentage points. The series counts funds with an increase at both firms.",
    limitation: "Each firm reports separately. Orders can pass through both firms. These counts reveal neither investor identity nor the side of a trade.",
    source: { name: "Jane Street and HRT Financial · Rule 605", url:JNST_REPORTS, observedAt:session,
      retrievedAt, sha256, releasedAt:null, frequency:"monthly",
      attribution:"The Daily Consensus calculations from JNST and HRTF monthly Rule 605 disclosures.",
      usage:"Changes in matched order shares only. Source reports stay private." },
    scores:{daily:null,weekly:null,monthly:null},
  };
}

function validateOrderMix(row: Signal, primary: Signal, cutoff: string) {
  const changes = Object.fromEntries(centers.map((center, i) => [center, Object.fromEntries(funds.map((f, j) =>
    [f, Math.round(row.metrics[funds.length*i+j].value*100)]))])) as OrderMix["changes"];
  const rebuilt = orderMixSignal({ method: "sec-covered-order-size-v1", changes,
    session:row.source.observedAt!, prior:primary.metrics[6].date, groups:row.metrics[10].value,
    retrievedAt:row.source.retrievedAt, sha256:row.source.sha256!, hrtf:primary.source.sha256! }, primary, cutoff);
  if (!isDeepStrictEqual(row, rebuilt)) throw Error("SEC order-size comparison differs from reported institutions");
}

export function validateWholesale(signals:Signal[],cutoff:string) {
  const matches=signals.filter(s=>s.id===WHOLESALE_ID);
  const mix = signals.filter(s=>s.id===ORDER_MIX_ID);
  if (mix.length > 1 || (mix.length && !matches.length)) throw Error("An order-size comparison requires both firms");
  if (!matches.length) return;
  const s=matches[0], [current,previous]=s.metrics.slice(5);
  if (matches.length!==1 || signals.some(r=>r.id===gap) || !current || !previous ||
      !s.source.observedAt || !s.source.sha256) throw Error("Missing or overlapping wholesale evidence");
  const changes=Object.fromEntries(funds.map((f,i)=>[f,Math.round(s.metrics[i].value*100)])) as WholesaleActivity["changes"];
  const reconstructed=wholesaleSignal({method:"hrtf-market-orders-v1",prior:previous.date,
    session:s.source.observedAt,retrievedAt:s.source.retrievedAt,sha256:s.source.sha256,
    priorRows:previous.value,rows:current.value,changes},cutoff);
  if (!isDeepStrictEqual(s,reconstructed)) throw Error("Wholesale activity differs from its five-fund calculation");
  if (mix.length) validateOrderMix(mix[0],s,cutoff);
}

export function replaceWholesale(snapshot:Snapshot,sample:Signal|null,mix:Signal|null=null) {
  if (mix && (!sample || mix.id!==ORDER_MIX_ID)) throw Error("Unrecognized order-size source");
  if (sample && sample.id!==WHOLESALE_ID) throw Error("Unrecognized execution source");
  const signals=snapshot.signals.filter(s=>s.id!==gap && s.id!==WHOLESALE_ID && s.id!==ORDER_MIX_ID);
  const errors=snapshot.collectionErrors.filter(e=>!e.startsWith(gap+":")&&!e.startsWith(WHOLESALE_ID+":")&&!e.startsWith(ORDER_MIX_ID+":"));
  const record=sample ?? missingSignals(snapshot.cutoff).find(s=>s.id===gap)!;
  signals.push(record);
  if (mix) signals.push(mix);
  if (!sample) errors.push(gap+": "+record.instruments.join(", ")+". "+record.summary);
  validateWholesale(signals,snapshot.cutoff);
  return {...snapshot,signals,collectionErrors:errors};
}
