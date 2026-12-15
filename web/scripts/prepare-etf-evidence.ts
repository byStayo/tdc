import { measuredSentiSense } from "../lib/consensus/sentisense-usage.ts";
import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {prepareEtfEvidence} from "../lib/consensus/etf-evidence-report.ts";
import {loadEtfEvidence,verifyEtfOriginals} from "../lib/consensus/etf-evidence-source.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.length && (args.length!==1 || args[0]!=="--free-only"))throw Error("Expected [--free-only]");
const release=await acquirePublicationLock(root,"etf-evidence");
let failure;
try {
  const checks=args.length ? await prepareEtfEvidence(root,{scheduled:false, receive:measuredSentiSense(root).receive}) : null;
  const at=new Date().toISOString();
  const rows=await loadEtfEvidence(root,at);
  await verifyEtfOriginals(root,rows,at);
  for(const s of rows) validateSourceCitation(s.source.url);
  console.log(JSON.stringify({checks,results:rows.map(s=>({
    id:s.id,summary:s.summary,observedAt:s.source.observedAt,retrievedAt:s.source.retrievedAt,
  }))}));
  if(rows.length!==9) process.exitCode=2;
} catch(error){
  failure={error};
  throw error;
} finally{
  await finishPublicationLock(release,failure);
}
