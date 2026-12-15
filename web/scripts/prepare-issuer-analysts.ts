import { measuredSentiSense } from "../lib/consensus/sentisense-usage.ts";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {acquirePublicationLock, finishPublicationLock} from "../lib/publication-lock.ts";
import {issuerMargin,replaceIssuerMargin} from "../lib/consensus/issuer-margin.ts";
import {loadIssuerMargin,loadIssuerEps,loadAdjustedPanel} from "../lib/consensus/issuer-margin-source.ts";
import {replaceAnalystPanel} from "../lib/consensus/issuer-analyst.ts";
import {holdingPanel,prepareIssuerAnalysis,verifyHoldingTargets} from "../lib/consensus/holding-target-source.ts";
import {issuerPanel, verifyIssuerAnalystOriginals} from "../lib/consensus/issuer-analyst-source.ts";
import {attachReview} from "../lib/consensus/reviewed.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--free-only")) throw Error("Expected [--free-only]");
const release = await acquirePublicationLock(root,"issuer-analysis");
let failure;
try {
  const checks = args.length ? await prepareIssuerAnalysis(root,{scheduled:false, receive:measuredSentiSense(root).receive}) : null;
  const read = async (name:string) => JSON.parse(await readFile(join(root,"lib/consensus",name),"utf8"));
  const [active,review] = await Promise.all([read("current.json"),read("reviewed-developments.json")]);
  const at = new Date().toISOString();
  const context = attachReview({...active,cutoff:at,issuedAt:at},review);
  const signals = [...await issuerPanel(root,context),...await holdingPanel(root,context.cutoff)];
  const panel = replaceAnalystPanel(context,signals);
  const confirmed = await loadIssuerMargin(root,context.cutoff).catch(()=>null);
  const adjusted = await loadAdjustedPanel(root,context.cutoff,fund=>{
    console.error("Adjusted company earnings need a source review for "+fund);
    process.exitCode=2;
  });
  const eps = await loadIssuerEps(root,context.cutoff).catch(()=>{
    console.error("Tesla EPS needs a new source review.");
    process.exitCode=2;
    return null;
  });
  const snapshot = replaceIssuerMargin(panel,confirmed,adjusted,eps);
  await verifyIssuerAnalystOriginals(root,snapshot);
  await verifyHoldingTargets(root,snapshot);
  const results = [...signals,...(confirmed?[confirmed]:[]),...(eps?[eps]:[]),...adjusted];
  for (const s of results) validateSourceCitation(s.source.url);
  console.log(JSON.stringify({checks,results:results.map(s=>({
    id:s.id, summary:s.summary, observedAt:s.source.observedAt, retrievedAt:s.source.retrievedAt,
  }))}));
  if (issuerMargin(at) && !confirmed) console.error("Quarterly operating margins need a new source review.");
  if (signals.length!==4 || (issuerMargin(at) && !confirmed)) process.exitCode=2;
} catch (error) {
  failure={error};
  throw error;
} finally {
  await finishPublicationLock(release,failure);
}
