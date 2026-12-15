/** Owner-only historical test. Never fetches candidate prices or changes an outcome. */
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableJSON } from "../lib/publication-storage.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { digest } from "../lib/consensus/history.ts";
import { pairFolder } from "../lib/consensus/paired-flow-source.ts";
import { pairedFlowReview } from "../lib/consensus/paired-flow-study.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
if(process.argv.length!==2)throw Error("Expected no arguments for the pinned offline comparison");
const release=await acquirePublicationLock(root,"pair-flow-check");
let failure;
try{
  const output=join(pairFolder(root),"comparison.json");
  const before=await readResearchReceipt<unknown>(output);
  const report=await pairedFlowReview(root,new Date().toISOString());
  const saved={report,sha256:digest(report)};
  if(before===null)await durableJSON(output,saved,true);
  if(!isDeepStrictEqual(await readResearchReceipt(output),saved))throw Error("Different paired comparison");
  const {results,gaps,...summary}=report.summary;
  console.log(JSON.stringify({source:"ETFIQ https://etfiq.com/flows/",...summary,sha256:saved.sha256,
    checks:results.map(r=>({fund:r.fund,hits:r.hits,brier:r.brier,prior:r.comparisons[0].hits,
      priorBrier:r.comparisons[0].brier,pass:r.pass}))},null,2));
} catch(error) {
  failure={error};
  throw error;
} finally {
  await finishPublicationLock(release,failure);
}
