import { fileURLToPath } from "node:url";
import { acquirePublicationLock,finishPublicationLock } from "../lib/publication-lock.ts";
import { collectWholesale,loadWholesale,verifyWholesale } from "../lib/consensus/wholesale-source.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";

const root=fileURLToPath(new URL("../",import.meta.url)),args=process.argv.slice(2);
if (args.length && (args.length!==1 || args[0]!=="--capture")) throw Error("Expected [--capture]");
const release=await acquirePublicationLock(root,"wholesale-activity");
let failure;
try {
  const capture=args.length ? await collectWholesale(root) : null;
  const cutoff=new Date().toISOString();
  const sample=await loadWholesale(root,cutoff);
  if (!sample) {
    console.log(JSON.stringify({status:"no_recent_disclosures"}));
    process.exitCode=2;
  } else {
    if (!capture) await verifyWholesale(root,[sample],cutoff);
    validateSourceCitation(sample.source.url);
    console.log(JSON.stringify({status:capture?.status??"replayed",period:sample.source.observedAt,summary:sample.summary,
      checkedGroups:sample.metrics[5].value+sample.metrics[6].value}));
  }
} catch(error) {
  failure={error}; throw error;
} finally {
  await finishPublicationLock(release,failure);
}
