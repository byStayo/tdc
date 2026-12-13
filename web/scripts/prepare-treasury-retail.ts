import { fileURLToPath } from "node:url";
import { acquirePublicationLock,finishPublicationLock } from "../lib/publication-lock.ts";
import { collectRetailSource,loadRetailSource,verifyRetailSource } from "../lib/consensus/treasury-retail-source.ts";
import { validateRetailAuction } from "../lib/consensus/treasury-retail.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.length && (args.length!==1 || args[0]!=="--capture")) throw Error("Expected [--capture]");
const release=await acquirePublicationLock(root,"treasury-retail");
let failure;
try {
  if(args.length) await collectRetailSource(root);
  const cutoff=new Date().toISOString();
  const signal=await loadRetailSource(root,cutoff);
  if(signal) {
    validateSourceCitation(signal.source.url);
    validateRetailAuction([signal],cutoff);
    await verifyRetailSource(root,[signal],cutoff);
    console.log(JSON.stringify({status:"verified",observedAt:signal.source.observedAt,retrievedAt:signal.source.retrievedAt,
      sales:signal.series.length*2,summary:signal.summary}));
  } else {
    console.log(JSON.stringify({status:"no_current_awards"}));
    process.exitCode=2;
  }
} catch(error) {
  failure={error}; throw error;
} finally {
  await finishPublicationLock(release,failure);
}
