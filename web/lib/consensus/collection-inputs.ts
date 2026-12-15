/** Owner-only check of the pinned, unissued collection. No network, outcome, enrollment or archive. */
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {acquirePublicationLock,finishPublicationLock} from "../publication-lock.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {digest} from "./history.ts";
import {checkInputDelivery,publishedInputs} from "./input-delivery.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {fixedSampleStatus,instant,type SavedFixedSample} from "./stocktwits-reader.ts";
import {newYorkDate} from "./time.ts";
import type {Snapshot} from "./types.ts";

type Saved=ReturnType<typeof fixedSampleStatus>;
type Monitor=ReturnType<typeof publishedInputs>;

// Only delivery and any missing family identifiers leave the reader. The
// sample cannot change a public comparison, a score, or a draft timestamp.
export function draftInputSummary(monitor:Monitor,fixed:Saved,asOf:string,
  unavailable:"not-collected"|"expired"|"unverified"="not-collected") {
  const delivery=checkInputDelivery(monitor,fixed,asOf);
  const session=exchangeSession(newYorkDate(asOf));
  const preopen=delivery.morning && delivery.today && !!session && asOf<session.openAt;
  const timing=delivery.timing==="none" ? fixed ? "unverified" : unavailable : delivery.timing;
  const causes={
    "not-collected":"no-private-sample",expired:"expired-sample",unverified:"unverified-sample",
    later:"finished-after-cutoff","later-window":"window-after-cutoff",ready:"author-minimum",
  } as const;
  const funds=delivery.rows.map(row=>({
    fund:row.fund,received:row.received,
    missing:row.cells.filter(c=>c.delivery==="missing").map(c=>{
      const stage=monitor.rows.find(r=>r.family===c.id)!.cells.find(s=>s.instrument===row.fund)!.stage;
      return {family:c.id,reason:c.id==="social" ? causes[timing] :
        stage==="input" ? "no-fund-comparison" : "no-current-input"};
    }),
  }));
  return {status:"preview" as const,checkedAt:asOf,preopen,total:delivery.total,received:delivery.available,
    completeFamilies:delivery.completeFamilies,publicComparisonsAndVotes:delivery.publicCells,
    projectedVotes:delivery.votes,socialTiming:timing,expiresAt:delivery.expiresAt,funds,
    completeBeforeOpen:preopen && delivery.allBeforeOpen};
}

export async function previewCollectionInputs(root:string,draft:Snapshot,sha256:string,baseEdition:string,
  clock=()=>new Date().toISOString()) {
  if(digest(draft)!==sha256)throw Error("Unpinned collection");
  const monitor=publishedInputs(draft);
  const release=await acquirePublicationLock(root,"collection-inputs","following-digest.lock");
  let failure;
  try {
    let unreadable=false;
    const sample=await readResearchReceipt<SavedFixedSample>(join(root,".editorial/stocktwits-sample.json"))
      .catch(()=>{unreadable=true;return null;});
    const after=await readResearchReceipt<Snapshot>(join(root,".consensus/last-collection.json"));
    const index:{id:string;sha256:string}[]=JSON.parse(await readFile(join(root,"public/consensus/index.json"),"utf8"));
    const base:Snapshot=JSON.parse(await readFile(join(root,"lib/consensus/current.json"),"utf8"));
    if(!after || digest(after)!==sha256 || base.id!==baseEdition || index.at(-1)?.id!==baseEdition ||
      index.at(-1)?.sha256!==digest(base) || draft.issuedAt<=base.issuedAt ||
      draft.cutoff<=base.cutoff)throw Error("Draft or base changed during the input check");
    const now=clock();
    let fixed:Saved=null;
    try { fixed=fixedSampleStatus(sample,now); } catch { unreadable=true; }
    const reason=unreadable ? "unverified" : !sample ? "not-collected" :
      instant(sample.expiresAt) && sample.expiresAt<=now ? "expired" : "unverified";
    return draftInputSummary(monitor,fixed,now,reason);
  } catch(error) {
    failure={error};
    throw error;
  } finally {
    await finishPublicationLock(release,failure);
  }
}
