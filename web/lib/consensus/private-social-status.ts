import { join } from "node:path";
import { readSourceCoverage } from "./sentisense-social.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { OUTLOOK_METHOD } from "./fund-outlook.ts";
import { MINIMUM_PARTICIPANTS } from "./bluesky.ts";
import { INSTRUMENTS } from "./types.ts";

const dayMs=86_400_000;
function fresh(d:{cutoff?:string;expiresAt?:string}|null,asOf:string) {
  if (!d?.cutoff || !d.expiresAt || ![d.cutoff,d.expiresAt,asOf].every(at=>typeof at==="string" &&
      Number.isFinite(Date.parse(at)) && new Date(at).toISOString()===at)) return false;
  const span=Date.parse(d.expiresAt)-Date.parse(d.cutoff);
  return d.cutoff<=asOf && asOf<d.expiresAt && span>0 && span<=dayMs;
}
const connections = new Map([
  ["ok","Read completed"],["partial","Partial delivery"],["skipped_free_only","Paid read skipped"],
  ["already_attempted","Daily request already used"],["not_configured","Account not connected"],
  ["unavailable","Access or delivery failed"],
]);
const delivery = new Map([
  ["window","Window covered"],["end","Stream ended"],["page_limit","Page limit"],
  ["timeout","Timed out"],["transport","Delivery failed"],["access","Access denied"],
  ["rate_limited","Rate limit"],["invalid","Source check failed"],["skipped","Skipped"],
]);
type Digest = {cutoff:string;expiresAt:string;x?:{status:string};instagram?:{status:string}};
type Delivery = {instrument:string;state:string;taggedParticipants:number|null;tagVsText:object|null;
  complete?:boolean;participants?:number|null;outlook?:{text?:Record<string,number>}|null};
type Coverage = {method:string;outlookMethod?:string; privateOnly:boolean; cutoff:string;expiresAt:string;minimum:number;
  readings:Delivery[]};

function outlookStatus(r:Delivery|null, method?:string) {
  if (!r?.complete || !(r.state==="window" || r.state==="end")) return "Withheld";
  if (method!==OUTLOOK_METHOD) return "No check";
  const n=r.participants;
  if (typeof n!=="number" || !Number.isSafeInteger(n) || n<0) return "Withheld";
  if (n<MINIMUM_PARTICIPANTS) return "Below minimum";
  const totals=r.outlook?.text;
  if (!totals) return "Withheld";
  const counts=["upward","downward","mixed","unclassified"].map(k=>totals[k]);
  if (counts.some(x=>!Number.isSafeInteger(x) || x<0) || counts.reduce((a,b)=>a+b,0)!==n) return "Withheld";
  return totals.upward+totals.downward>0 ? "Explicit views found" : "No clear views";
}

/** Private operational states only. Never copy counts, account details,
 * arbitrary provider messages, directions or individual annotations. */
export async function socialStatus(root:string,asOf:string) {
  const folder=join(root,".editorial");
  const digest=await readResearchReceipt<Digest>(join(folder,"following-digest.json")).catch(()=>null);
  const stock=await readResearchReceipt<Coverage>(join(folder,"stocktwits-current.json")).catch(()=>null);
  const account=(key:"x"|"instagram")=>digest && fresh(digest,asOf) ?
    connections.get(digest[key]?.status ?? "") ?? "Check delivery" : "No current check";
  const funds=INSTRUMENTS.filter(f=>f!=="MARKET");
  const valid = stock && stock.privateOnly===true &&
    (stock.method==="stocktwits-native-single-fund-v1" || stock.method==="stocktwits-native-single-fund-v2") &&
    stock.minimum===MINIMUM_PARTICIPANTS && fresh(stock,asOf) && Array.isArray(stock.readings) &&
    stock.readings.length===funds.length && funds.every((f,i)=>stock.readings[i]?.instrument===f);
  const rows = funds.map((fund,i)=>{
    const r = valid ? stock.readings[i] : null;
    const usable = r && ["end","window","page_limit"].includes(r.state);
    const checked = usable && Number.isSafeInteger(r.taggedParticipants) && r.taggedParticipants!>=0;
    const threshold = checked && r.taggedParticipants!>=MINIMUM_PARTICIPANTS && !!r.tagVsText;
    return {fund,delivery:r ? delivery.get(r.state) ?? "Check delivery" : "No current check",
      outlook:outlookStatus(r,valid ? stock.outlookMethod : undefined),
      tags:!checked ? "Withheld" : threshold ? "Self-tag check available" : "Below tag minimum"};
  });
  const platforms=await readSourceCoverage(root,asOf).catch(()=>null);
  return {platforms,x:account("x"),instagram:account("instagram"),stocktwits:rows,
    stocktwitsExpiresAt:valid ? stock.expiresAt : null};
}
