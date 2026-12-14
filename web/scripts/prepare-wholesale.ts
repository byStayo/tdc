import { fileURLToPath } from "node:url";
import { acquirePublicationLock,finishPublicationLock } from "../lib/publication-lock.ts";
import { collectWholesale,loadWholesale,loadOrderMix,verifyWholesale } from "../lib/consensus/wholesale-source.ts";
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
    const mix=await loadOrderMix(root,sample,cutoff);
    if (!capture || capture.orderMix.status!=="captured") await verifyWholesale(root,mix?[sample,mix]:[sample],cutoff);
    if (mix) validateSourceCitation(mix.source.url);
    validateSourceCitation(sample.source.url);
    console.log(JSON.stringify({status:capture?.status??"replayed",period:sample.source.observedAt,summary:sample.summary,
      orderMix: mix ? {firms:2,funds:5,matchedGroups:mix.metrics[10].value,summary:mix.summary} : "awaiting_matching_reports",
      checkedGroups:sample.metrics[5].value+sample.metrics[6].value}));
  }
} catch(error) {
  failure={error}; throw error;
} finally {
  await finishPublicationLock(release,failure);
}
