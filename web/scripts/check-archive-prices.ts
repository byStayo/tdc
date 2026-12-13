import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { archivePriceCoverage } from "../lib/consensus/archive-price-coverage.ts";
import { ARCHIVE_DAYS, archivePriceSources } from "../lib/consensus/archive-price-sources.ts";
import { digest, indexedPublications } from "../lib/consensus/history.ts";
import { outcomeKey } from "../lib/consensus/evaluation.ts";
import { PUBLIC_OUTCOME_INDEX, validateOutcomeIndex } from "../lib/consensus/outcome-ledger.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if (args.length>1 || (args.length && args[0]!=="--capture")) throw Error("Use [--capture] to complete the first seven sessions from free originals");
const directory=resolve(root,".consensus/private-research/archive-prices-v1");

// A later settlement may insert identities anywhere in the outcome index.
// Freeze the public metadata only. Never infer which identities were accepted
// on the review date from their present position or today's settlement state.
const baseline="662a5bb8af7f27d854418ec57a04a44d6ae128e8";
const issueHash="65c10c72030607d84658faeaeb72d33710273240f761271c275d417c92322f3a";
const identityHash="8872ba99c9718823521a65e9f67495c0ba8e44674d0164febc13782d532846ef";

async function reviewInputs() {
  const {history:current}=await indexedPublications(root,true);
  const history=current.slice(0,62);
  if (digest(history)!==issueHash) throw Error("Original archive identity or sequence changed");
  const live:unknown=JSON.parse(await readFile(resolve(root,PUBLIC_OUTCOME_INDEX),"utf8"));
  validateOutcomeIndex(live);
  const path=resolve(directory,"reviewed-identities.json");
  const saved=await readResearchReceipt(path);
  const approved:unknown=saved ?? (digest(live)===identityHash ? live :
    JSON.parse(execFileSync("git",["show",baseline+":web/public/consensus/outcomes.json"],
      {cwd:root,encoding:"utf8",timeout:15_000,maxBuffer:200_000})));
  validateOutcomeIndex(approved);
  const accepted=new Set(live.map(outcomeKey));
  if (digest(approved)!==identityHash || !approved.every(item=>accepted.has(outcomeKey(item))))
    throw Error("Original settlement identity is missing or changed");
  if (!saved) await durableJSON(path,approved,true);
  return {history,approved};
}

async function run() {
  await durableDirectory(directory,0o700);
  const {history,approved}=await reviewInputs();
  const checks=await archivePriceSources(root,args.includes("--capture"));
  // Prices and cash are disposed of at the source boundary. Only compare
  // source agreement to the calendar and published settlement identities.
  const coverage=archivePriceCoverage(history,approved,ARCHIVE_DAYS,checks.map(c=>c.source));
  const report={method:"archive-regular-price-review-v1",input:digest({history,approved,checks}),
    sources:checks.map(({source:s})=>({fund:s.fund,checked:s.checked,withinLimits:s.withinLimits,
      cashVerified:s.cashChecks.filter(c=>c.verified).length,exceptions:s.exceptions})),coverage};
  const sha256=digest(report);
  const path=resolve(directory,sha256+".json");
  if (!await readResearchReceipt(path)) await durableJSON(path,report,true);
  if (digest(await readResearchReceipt(path))!==sha256) throw Error("Private source comparison changed");
  const checked=JSON.parse(execFileSync("python3",["-B","scripts/verify-archive-prices.py",sha256],
    {cwd:root,encoding:"utf8",timeout:90_000,maxBuffer:8192}));
  if (checked.sha256!==sha256 || checked.fundSessions!==140 || checked.cohorts!==15 ||
      digest(checked.totals)!==digest(coverage.totals)) throw Error("Independent archive comparison differs");
  const summary={sha256,checkedAt:new Date().toISOString()};
  await durableJSON(resolve(directory,"verified.json"),summary);
  return {scope:"private source comparison only",...summary,summary:coverage.totals,
    sources:report.sources,settlementsAdded:coverage.settlementsAdded,training:coverage.training};
}
const release=await acquirePublicationLock(root,"private-archive-price-review");
let failure:{error:unknown}|undefined;
try {console.log(JSON.stringify(await run(),null,2));}
catch (error) {failure={error};throw error;}
finally {await finishPublicationLock(release,failure);}
