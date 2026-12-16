import { resolve } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { latestFirstRateSession } from "./firstrate.ts";
import { verifiedTltCoreBar } from "./free-regular-daily.ts";
import { digest } from "./history.ts";
import { readTltPremarketEvidence } from "./market-history-premarket.ts";
import { checkedTltCoreFifth, reviewedMarketHistoryRangeSources } from "./market-history-ranges.ts";
import { rangeInstant, type SessionRange } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

const method = "tlt-completed-core-from-extended-v1";
const directory = (root:string) => resolve(root,".consensus/private-market-history/tlt-core-observation-v1");
const filename = (root:string, day:string) => resolve(directory(root),day+".json");
const time = ()=>new Date().toISOString();

type Proof = { method:typeof method; session:string; verifiedAt:string; closeFifth:number;
  hourlyReview:string; regularDailyReview:string };
type Saved = { proof:Proof; sha256:string };

async function derive(root:string,day:string,cutoff:string) {
  const evidence=await readTltPremarketEvidence(root,cutoff);
  if (!evidence || evidence.session!==day || evidence.signal.status!=="available" ||
      !evidence.signal.source.sha256 || evidence.originals.some(d=>new URL(d.source).searchParams.get("hours")!=="extended"))
    return null;
  const {daily,receipt}=await verifiedTltCoreBar(root,day,cutoff);
  const closeFifth=checkedTltCoreFifth(day,evidence.originals,cutoff,daily);
  return {closeFifth,hourlyReview:evidence.signal.source.sha256,regularDailyReview:receipt};
}

/** A separate immutable provenance chain for a coarse observation. Never
 * return an extended file through a normal price-control reader. */
export async function readTltCoreRange(root:string,day:string,asOf:string):Promise<SessionRange|null>{
  const clock=exchangeSession(day);
  if (!clock || !rangeInstant(asOf)) throw Error("Invalid range observation session or cutoff");
  const record=await readResearchReceipt<Saved>(filename(root,day));
  if (!record) return null;
  const {proof,sha256}=record;
  if (!proof || proof.session!==day || proof.method!==method || !rangeInstant(proof.verifiedAt) ||
      proof.verifiedAt<=clock.closeAt || digest(proof)!==sha256) throw Error("Changed TLT core observation");
  if (proof.verifiedAt>asOf) return null;
  const data=await derive(root,day,proof.verifiedAt);
  if (!data || digest({method,session:day,verifiedAt:proof.verifiedAt,...data})!==sha256)
    throw Error("TLT range no longer matches its four original grids and regular daily receipt");
  return {fund:"TLT",session:day,closeFifth:data.closeFifth,observedAt:clock.closeAt,
    verifiedAt:proof.verifiedAt,receiptSha256:sha256};
}

/** The caller owns the existing publication lock. Entirely offline. */
export async function prepareTltCoreRange(root:string) {
  const start=time(), session=latestFirstRateSession(start), clock=exchangeSession(session)!;
  if (Date.parse(clock.closeAt)-Date.parse(clock.openAt)!==390*60_000) return {session,status:"short_session"};
  if (await reviewedMarketHistoryRangeSources(root,"TLT",session,start)) return {session,status:"regular_already_verified"};
  if (await readTltCoreRange(root,session,start)) return {session,status:"cached"};
  const data=await derive(root,session,start);
  if (!data) return {session,status:"no_complete_extended_delivery"};
  const verifiedAt=time();
  if (verifiedAt<start || latestFirstRateSession(verifiedAt)!==session)
    throw Error("Session changed during TLT range verification");
  const proof:Proof={method,session,verifiedAt,...data};
  await durableDirectory(directory(root),0o700);
  await durableJSON(filename(root,session),{proof,sha256:digest(proof)},true);
  const row=await readTltCoreRange(root,session,time());
  if (!row) throw Error("Cannot reproduce the saved TLT range");
  return {session,status:"verified",verifiedAt:row.verifiedAt,observationOnly:true};
}
