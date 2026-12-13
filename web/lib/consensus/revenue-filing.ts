import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { revenueReleasePanel, type ReleaseCompany } from "./revenue-release-panel.ts";
import { newYorkDate } from "./time.ts";

type Pending="scheduled"|"awaiting_check"|"awaiting_announcement"|"awaiting_statement"|"review";
type Matched={status:"checked";basis:"exact"|"rounding_overlap";lowerUsd:number;upperUsd:number;
  evidence:string;accepted:[string,string];verifiedAt:string};
type Filing={ticker:string;period:string;cik:string;event:string;end:string} &
  ({status:Pending}|Matched);
type Estimate={at:string;end:string;mean:number};
export type Comparison={state:Pending}|{state:"above"|"below"|"within_precision";basis:Matched["basis"]};
export const filingLabels:Record<Comparison["state"],string>={
  scheduled:"Estimate sealed · Awaiting announcement",
  awaiting_check:"Next SEC check due",
  awaiting_announcement:"No matching SEC release yet",
  awaiting_statement:"Announcement received · Awaiting statement",
  review:"Check original documents",
  above:"Revenue above estimate",below:"Revenue below estimate",
  within_precision:"Too close to distinguish after rounding",
};

const seconds=(s:string)=>typeof s==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s)&&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s.replace(/:\d\dZ$/,t=>t.slice(0,-1)+".000Z");
const review={state:"review"} as const;

export function compareFiling(company:ReleaseCompany,estimate:Estimate,row:Filing,asOf:string):Comparison{
  if(!row||row.ticker!==company.ticker||row.cik!==String(company.cik).padStart(10,"0") ||
    row.event!==company.event || row.period!==company.period || row.end!==estimate.end ||
    !Number.isFinite(estimate.mean) || estimate.mean<=0 || !seconds(asOf) || !seconds(estimate.at) ||
    Date.parse(estimate.at)>Date.parse(asOf) || newYorkDate(estimate.at)>=company.event)return review;
  const due=newYorkDate(asOf)>=company.event;
  if(!due)return row.status==="scheduled"?{state:"scheduled"}:review;
  if(row.status!=="checked"){
    if(row.status==="awaiting_check"||row.status==="awaiting_announcement"||row.status==="awaiting_statement")
      return {state:row.status};
    return review;
  }
  const {lowerUsd,upperUsd,basis,accepted,verifiedAt,evidence}=row;
  if(!seconds(verifiedAt)||Date.parse(verifiedAt)>Date.parse(asOf)||typeof evidence!=="string"||
    !/^[0-9a-f]{64}$/.test(evidence)||!Array.isArray(accepted)||accepted.length!==2||
    !accepted.every(s=>seconds(s)&&newYorkDate(s)>=company.event&&Date.parse(s)<=Date.parse(verifiedAt)))
    return review;
  const rounding=basis==="rounding_overlap";
  const step=company.ticker==="ABM"||company.ticker==="DRI"?100000:1000000;
  if(!Number.isSafeInteger(lowerUsd)||!Number.isSafeInteger(upperUsd)||lowerUsd<=0||
    (rounding?company.ticker!=="ABM":basis!=="exact") || upperUsd-lowerUsd!==(rounding?step/2:step) ||
    lowerUsd%step!==step/2 && !(rounding && lowerUsd%step===0))return review;
  // The displayed last decimal describes an interval. Do not infer an
  // earnings surprise from an estimate on or inside a rounding boundary.
  return {state:estimate.mean<lowerUsd?"above":estimate.mean>upperUsd?"below":"within_precision",basis};
}

const script=fileURLToPath(new URL("../../scripts/verify-revenue-results.py",import.meta.url));
export function reportedRevenues(root:string,asOf:string,capture:boolean) {
  if(resolve(root)!==resolve(fileURLToPath(new URL("../../",import.meta.url))))
    throw Error("Replay the filing evidence only from the publishing root");
  const args=capture?["--capture"]:["--as-of",asOf];
  const packet:{cohort:string;rows:Filing[]}=JSON.parse(execFileSync("python3",["-B",script,...args],
    {encoding:"utf8",timeout:capture?150_000:15_000,maxBuffer:32768,stdio:["ignore","pipe","pipe"]}));
  if(packet.cohort!=="original" || !Array.isArray(packet.rows) || packet.rows.length!==revenueReleasePanel.length)
    throw Error("Missing original results packet");
  return packet.rows;
}
