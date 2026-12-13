import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {captureReleaseEstimates,revenueReleaseStatus} from "../lib/consensus/revenue-release-source.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.length>1 || (args.length && args[0]!=="--free-only"))throw Error("Expected [--free-only]");
const lock=await acquirePublicationLock(root,"upcoming-company-results");
let failure;
try {
  const capture=args.length ? await captureReleaseEstimates(root,{scheduled:false}):null;
  const {rows,verified}=await revenueReleaseStatus(root);
  console.log(JSON.stringify({privateOnly:true,capture,verified,comparisons:rows.map(({ticker,event,status})=>({ticker,event,status}))}));
  if(verified!==rows.length)process.exitCode=2;
} catch(e) {
  const error=new Error(e instanceof Error && e.message.startsWith("Revenue comparison needs review") ?
    e.message : "Cannot confirm revenue evidence. Check the access and receipt states.");
  failure={error};
  console.error(error.message);
  process.exitCode=1;
} finally {
  await finishPublicationLock(lock,failure);
}
