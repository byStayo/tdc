import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {acquirePublicationLock, finishPublicationLock} from "../lib/publication-lock.ts";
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
  const checks = args.length ? await prepareIssuerAnalysis(root,{scheduled:false}) : null;
  const read = async (name:string) => JSON.parse(await readFile(join(root,"lib/consensus",name),"utf8"));
  const [active,review] = await Promise.all([read("current.json"),read("reviewed-developments.json")]);
  const at = new Date().toISOString();
  const context = attachReview({...active,cutoff:at,issuedAt:at},review);
  const signals = [...await issuerPanel(root,context),...await holdingPanel(root,context.cutoff)];
  const snapshot = replaceAnalystPanel(context,signals);
  await verifyIssuerAnalystOriginals(root,snapshot);
  await verifyHoldingTargets(root,snapshot);
  for (const s of signals) validateSourceCitation(s.source.url);
  console.log(JSON.stringify({checks,results:signals.map(s=>({
    id:s.id, summary:s.summary, observedAt:s.source.observedAt, retrievedAt:s.source.retrievedAt,
  }))}));
  if (signals.length!==4) process.exitCode=2;
} catch (error) {
  failure={error};
  throw error;
} finally {
  await finishPublicationLock(release,failure);
}
