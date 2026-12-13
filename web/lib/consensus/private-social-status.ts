import { join } from "node:path";
import { readSourceCoverage } from "./sentisense-social.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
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
type Coverage = {method:string; privateOnly:boolean; cutoff:string;expiresAt:string;minimum:number;
  readings:{instrument:string;state:string;taggedParticipants:number|null;tagVsText:object|null}[]};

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
      tags:!checked ? "Withheld" : threshold ? "Self-tag check available" : "Below tag minimum"};
  });
  const platforms=await readSourceCoverage(root,asOf).catch(()=>null);
  return {platforms,x:account("x"),instagram:account("instagram"),stocktwits:rows,
    stocktwitsExpiresAt:valid ? stock.expiresAt : null};
}
