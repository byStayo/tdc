import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {dailyRuleBoard} from "../lib/consensus/daily-rule-board.ts";
import {effectiveStatus} from "../lib/consensus/engine.ts";
import {digest} from "../lib/consensus/history.ts";
import {privateCollectionStatus} from "../lib/consensus/private-collection-status.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {INSTRUMENTS,type Snapshot} from "../lib/consensus/types.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const [sha256,baseEdition,...rest]=process.argv.slice(2);
if(rest.length || !/^[a-f0-9]{64}$/.test(sha256) || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(baseEdition))
  throw Error("Expected the reviewed draft SHA256 and base edition");
const path=".consensus/last-collection.json";
const draft=await readResearchReceipt<Snapshot>(join(root,path));
if(!draft || digest(draft)!==sha256)throw Error("Collection changed. Review the latest receipt.");
const {checkReferenceRights}=await import("../lib/consensus/cboe-website-access.ts");
checkReferenceRights(draft.signals,draft.cutoff);
const {verifyChartAndOptionOriginals}=await import("../lib/consensus/etf-move-source.ts");
await verifyChartAndOptionOriginals(root,draft.signals,draft.cutoff);
const {verifySecFundReport}=await import("../lib/consensus/private-fund-report.ts");
await verifySecFundReport(root,draft.signals,draft.cutoff);
const {verifyDanishHouseholdOriginals}=await import("../lib/consensus/danish-household-source.ts");
await verifyDanishHouseholdOriginals(root,draft.signals,draft.cutoff);
const {verifyRealYieldOriginals}=await import("../lib/consensus/treasury-real-yields-source.ts");
await verifyRealYieldOriginals(root,draft.signals,draft.cutoff);
const {verifyIssuerAnalystOriginals}=await import("../lib/consensus/issuer-analyst-source.ts");
const {verifyHoldingTargets}=await import("../lib/consensus/holding-target-source.ts");
await verifyIssuerAnalystOriginals(root,draft);
await verifyHoldingTargets(root,draft);
if(draft.signals.some(s=>s.etfFlowUpdate)){
  const {verifyFlowUpdates}=await import("../lib/consensus/etf-flow-peers.ts");
  const {readStudyArchive}=await import("../lib/consensus/study-input-preview.ts");
  await verifyFlowUpdates(root,draft,await readStudyArchive(root,baseEdition,draft.cutoff));
}
const {verifyManagerOriginals}=await import("../lib/consensus/manager-source.ts");
await verifyManagerOriginals(root,draft.signals,draft.cutoff);
const {verifyFuturesAccounts}=await import("../lib/consensus/futures-source.ts");
await verifyFuturesAccounts(root,draft.signals,draft.cutoff);
const {verifyOptionInterest}=await import("../lib/consensus/futures-options.ts");
await verifyOptionInterest(root,draft.signals,draft.cutoff);
const {verifyOptionPrints}=await import("../lib/consensus/option-interest-proof.ts");
await verifyOptionPrints(root,draft.signals,draft.cutoff);
const {verifyGdeltWindow}=await import("../lib/consensus/news-window-proof.ts");
await verifyGdeltWindow(root,draft);
const {verifyJoltsOriginals}=await import("../lib/consensus/jolts-source.ts");
await verifyJoltsOriginals(root,draft.signals,draft.cutoff);
const {verifyProjectionOriginals}=await import("../lib/consensus/fed-projections-source.ts");
await verifyProjectionOriginals(root,draft.signals,draft.cutoff);
const {verifyIssuerMargin}=await import("../lib/consensus/issuer-margin-source.ts");
await verifyIssuerMargin(root,draft.signals,draft.cutoff);
const {verifyDealerPolicy}=await import("../lib/consensus/nyfed-desk-survey.ts");
await verifyDealerPolicy(root,draft.signals,draft.cutoff);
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
const now=new Date().toISOString();
const {nextRuleTarget}=await import("../lib/consensus/daily-rule-features.ts");
if(now>summary.deadline || nextRuleTarget(now)!==summary.target)throw Error("The issue window closed during review");
const scopes=INSTRUMENTS.map(scope=>{
  const items=rows.filter(r=>r.scope===scope);
  return {scope,readings:items.length,matched:items.filter(r=>r.state==="verified").length,
    missing:items.filter(r=>r.state!=="verified").map(({family,provider,state,reason})=>({family,provider,state,reason})),
    gained:items.filter(r=>r.change==="gained").map(r=>r.family),
    lost:items.filter(r=>r.change==="lost").map(r=>r.family)};
});
console.log(JSON.stringify({baseEdition,sha256,cutoff:draft.cutoff,checkedAt:now,...summary,
  approvedForPublication:false,signalLosses:result.losses,unregistered,scopes},null,2));
if(summary.originalFailed || summary.lost || result.losses.length || unregistered.length)process.exitCode=2;
