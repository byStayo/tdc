import { measuredSentiSense } from "../lib/consensus/sentisense-usage.ts";
import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {captureReleaseEstimates,collectRevenueResults,revenueReleaseStatus} from "../lib/consensus/revenue-release-source.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.length>1 || (args.length && !["--free-only","--scheduled"].includes(args[0])))
  throw Error("Expected [--free-only | --scheduled]");
const lock=await acquirePublicationLock(root,"upcoming-company-results");
let failure;
try {
  const capture=args[0]==="--free-only" ? await captureReleaseEstimates(root,{scheduled:false,receive:measuredSentiSense(root).receive}):null;
  const {rows,verified}=args[0]==="--scheduled"?await collectRevenueResults(root):await revenueReleaseStatus(root);
  console.log(JSON.stringify({privateOnly:true,capture,verified,comparisons:rows.map(({ticker,event,status,filing})=>
    ({ticker,event,status,result:filing.state,...("basis" in filing?{basis:filing.basis}:{})}))}));
  if(verified!==rows.length||rows.some(r=>r.filing.state==="review"))process.exitCode=2;
} catch(e) {
  const error=new Error(e instanceof Error && e.message.startsWith("Revenue comparison needs review") ?
    e.message : "Cannot confirm revenue evidence. Check the access and receipt states.");
  failure={error};
  console.error(error.message);
  process.exitCode=1;
} finally {
  await finishPublicationLock(lock,failure);
}
