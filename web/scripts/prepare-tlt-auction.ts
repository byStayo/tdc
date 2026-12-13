import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { prepareTltAuctionTrend } from "../lib/consensus/tlt-auction-source.ts";

const args=process.argv.slice(2);
if(args.length && (args.length!==1 || args[0]!=="--free-only"))throw Error("Expected [--free-only]");
const root=fileURLToPath(new URL("../",import.meta.url));
const release=await acquirePublicationLock(root,"tlt-auction-trend");
let failure;
try {
  console.log(JSON.stringify(await prepareTltAuctionTrend(root,{live:args.length===1,signal:AbortSignal.timeout(55000)})));
} catch(error) {failure={error};throw error;}
finally {await finishPublicationLock(release,failure);}
