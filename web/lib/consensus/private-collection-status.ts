import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { effectiveStatus } from "./engine.ts";
import { digest, validateSnapshot } from "./history.ts";
import { FAMILIES } from "./registry.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import type { DailyRuleBoard } from "./daily-rule-board.ts";
import type { PendingRuleCheck } from "./pending-rule-check.ts";
import type { Snapshot } from "./types.ts";

export type CollectionPin = { baseEdition:string; sha256:string; draft:string; signals:number; available:number };
const file = ".consensus/last-collection.json";
const day = 86_400_000;

// Source availability in a pinned unpublished collection is separate from
// the current edition. It cannot supply an enrollment, a vote or an outcome.
export function collectionCounts(base:Snapshot, draft:Snapshot, pin:CollectionPin, asOf:string) {
  if (!pin || pin.draft!==file || pin.baseEdition!==base.id || digest(draft)!==pin.sha256 ||
      draft.issuedAt<=base.issuedAt || draft.cutoff<=base.cutoff || draft.issuedAt>asOf ||
      new Date(asOf).toISOString()!==asOf || Date.parse(asOf)-Date.parse(draft.cutoff)>=day ||
      pin.signals!==draft.signals.length) throw Error("Collection reference changed or expired");
  validateSnapshot(draft);
  const losses: { family: typeof FAMILIES[number]["id"]; id:string; state:string }[] = [];
  const older: { family: typeof FAMILIES[number]["id"]; id:string }[] = [];
  const rows = FAMILIES.map(({id})=>{
    const inputs=draft.signals.filter(s=>s.family===id);
    const available=inputs.filter(s=>effectiveStatus(s,draft.cutoff)==="available");
    const prior=base.signals.filter(s=>s.family===id && effectiveStatus(s,base.cutoff)==="available");
    const current=new Map(available.map(s=>[s.id,s]));
    const previous=new Map(prior.map(s=>[s.id,s]));
    const missing=prior.filter(s=>!current.has(s.id)||(s.futuresAccounts&&!current.get(s.id)?.futuresAccounts)||
      (s.optionInterestReports&&!current.get(s.id)?.optionInterestReports)||
      (s.optionAccountPairs&&(!current.get(s.id)?.optionAccountPairs ||
        (s.optionAccountPairs.volatilityNetBps&&!current.get(s.id)?.optionAccountPairs?.volatilityNetBps))));
    for(const s of available) {
      const issued=previous.get(s.id)?.source.observedAt;
      const observed=s.source.observedAt;
      if(issued && (!observed || Date.parse(observed)<Date.parse(issued)))
        older.push({family:id,id:s.id});
    }
    for(const s of missing) {
      // Report only the identifier of a previously issued input. Never
      // include provider responses, raw errors or private evidence here.
      const row=inputs.find(r=>r.id===s.id);
      const state=current.has(s.id)?"missing account breakdown":row?effectiveStatus(row,draft.cutoff):"absent";
      losses.push({family:id,id:s.id,state});
    }
    return {
      family:id, available:available.length, total:inputs.length,
      added:available.filter(s=>!previous.has(s.id)).length,
      advanced:available.filter(s=>{
        const old=previous.get(s.id)?.source.observedAt, next=s.source.observedAt;
        return old && next && Date.parse(next)>Date.parse(old);
      }).length,
      lost:missing.length,
    };
  });
  const sum=(key:"total"|"available"|"added"|"advanced"|"lost")=>rows.reduce((n,r)=>n+r[key],0);
  if (pin.available!==sum("available") || sum("total")!==pin.signals ||
      new Set(draft.signals.map(s=>s.id)).size!==pin.signals) throw Error("Collection totals disagree");
  return { status:"pending" as const, cutoff:draft.cutoff, total:pin.signals, available:pin.available,
    added:sum("added"), advanced:sum("advanced"), lost:sum("lost"), losses, older, rows };
}

export type PendingCollection = null | {status:"unverified"} |
  (ReturnType<typeof collectionCounts> & {rules?:PendingRuleCheck});

export async function privateCollectionStatus(root:string, edition:string, asOf:string, pin?:CollectionPin,
  board?:DailyRuleBoard):Promise<PendingCollection> {
  try {
    // Only the existing publisher can supply the path. Never follow a path from a saved receipt.
    const ref = pin ?? (await readResearchReceipt<{consensus:CollectionPin}>(
      resolve(root,".editorial/latest-preparation.json")))?.consensus;
    if (!pin && (!ref || ref.baseEdition!==edition)) return null;
    if (!ref || ref.baseEdition!==edition) throw Error("Wrong collection base");
    const base:Snapshot=JSON.parse(await readFile(
      resolve(root,"lib/consensus/current.json"),"utf8"));
    const draft=await readResearchReceipt<Snapshot>(resolve(root,file));
    if (base.id!==edition || !draft) throw Error("Missing collection");
    if (!pin && (draft.issuedAt<=base.issuedAt || Date.parse(asOf)-Date.parse(draft.cutoff)>=day)) return null;
    const counts=collectionCounts(base,draft,ref,asOf);
    if(!board)return counts;
    if(board.edition!==edition || board.asOf!==asOf)throw Error("Wrong study comparison");
    const {readStudyArchive}=await import("./study-input-preview.ts");
    const {inspectPendingRules}=await import("./pending-rule-check.ts");
    if(digest(await readStudyArchive(root,edition,asOf))!==digest(base))throw Error("Incorrect issued base");
    const rules=await inspectPendingRules(root,draft,board);
    const after=await readResearchReceipt<Snapshot>(resolve(root,file));
    if(!after || digest(after)!==ref.sha256 ||
        digest(JSON.parse(await readFile(resolve(root,"lib/consensus/current.json"),"utf8")))!==digest(base))
      throw Error("Inputs changed during the comparison");
    return {...counts,rules};
  } catch { return { status:"unverified" as const }; }
}
