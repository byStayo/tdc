import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {previewCollectionInputs} from "../lib/consensus/collection-inputs.ts";
import {dailyRuleBoard} from "../lib/consensus/daily-rule-board.ts";
import {effectiveStatus} from "../lib/consensus/engine.ts";
import {digest,verifyCollectedSources} from "../lib/consensus/history.ts";
import {privateCollectionStatus} from "../lib/consensus/private-collection-status.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {INSTRUMENTS,type Snapshot} from "../lib/consensus/types.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const [sha256,baseEdition,...rest]=process.argv.slice(2);
const requireInputs=rest.length===1 && rest[0]==="--require-inputs";
if((rest.length && !requireInputs) || !/^[a-f0-9]{64}$/.test(sha256) || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(baseEdition))
  throw Error("Expected REVIEWED_DRAFT_SHA256 BASE_EDITION [--require-inputs]");
const path=".consensus/last-collection.json";
const draft=await readResearchReceipt<Snapshot>(join(root,path));
if(!draft || digest(draft)!==sha256)throw Error("Collection changed. Review the latest receipt.");
const {checkReferenceRights}=await import("../lib/consensus/cboe-website-access.ts");
checkReferenceRights(draft.signals,draft.cutoff);
await verifyCollectedSources(root,draft);
if(draft.signals.some(s=>s.etfFlowUpdate)){
  const {verifyFlowUpdates}=await import("../lib/consensus/etf-flow-peers.ts");
  const {readStudyArchive}=await import("../lib/consensus/study-input-preview.ts");
  await verifyFlowUpdates(root,draft,await readStudyArchive(root,baseEdition,draft.cutoff));
}
const asOf=new Date().toISOString();
const board=await dailyRuleBoard(root,baseEdition,asOf);
const result=await privateCollectionStatus(root,baseEdition,asOf,{
  baseEdition,sha256,draft:path,signals:draft.signals.length,
  available:draft.signals.filter(s=>effectiveStatus(s,draft.cutoff)==="available").length,
},board);
if(result?.status!=="pending" || result.rules?.status!=="checked")
  throw Error("The collection, base or review window changed. Check the original preparation.");
const {rows,...summary}=result.rules;
const unregistered=board.groups.flatMap(g=>g.checks.filter(c=>!c.registeredAt)
  .map(c=>({rule:g.rule,scope:g.scope,instrument:c.instrument})));
const inputs=await previewCollectionInputs(root,draft,sha256,baseEdition);
const {nextRuleTarget}=await import("../lib/consensus/daily-rule-features.ts");
const now=new Date().toISOString();
if(now<inputs.checkedAt || (inputs.expiresAt && inputs.expiresAt<=now))throw Error("Input preview expired during review");
if(now>summary.deadline || nextRuleTarget(now)!==summary.target)throw Error("The issue window closed during review");
const scopes=INSTRUMENTS.map(scope=>{
  const items=rows.filter(r=>r.scope===scope);
  return {scope,readings:items.length,matched:items.filter(r=>r.state==="verified").length,
    missing:items.filter(r=>r.state!=="verified").map(({family,provider,state,reason})=>({family,provider,state,reason})),
    gained:items.filter(r=>r.change==="gained").map(r=>r.family),
    lost:items.filter(r=>r.change==="lost").map(r=>r.family)};
});
console.log(JSON.stringify({baseEdition,sha256,cutoff:draft.cutoff,checkedAt:now,...summary,
  approvedForPublication:false,inputs,signalLosses:result.losses,olderObservations:result.older,unregistered,scopes},null,2));
if(summary.originalFailed || summary.lost || result.losses.length || result.older.length || unregistered.length ||
  (requireInputs && !inputs.completeBeforeOpen))process.exitCode=2;
