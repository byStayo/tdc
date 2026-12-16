/** Offline. Hold the publisher lock for a consistent view and emit only the comparison. */
import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {ETF_SYMBOLS} from "../lib/consensus/marketparquet.ts";
import {replaySampleSession} from "../lib/consensus/marketparquet-session-review.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const [day,...args]=process.argv.slice(2);
const record=args.length===1&&args[0]==="--record-board";
const release=await acquirePublicationLock(root,"marketparquet-sample-check");
let failure:{error:unknown}|undefined;
try {
  const result=await replaySampleSession(root,day,record?[]:args,record);
  console.log(JSON.stringify(result,null,2));
  if(result.matched!==ETF_SYMBOLS.length||result.eligibleOutcomes!==ETF_SYMBOLS.length||
    result.boundariesDue!==result.boundariesVerified)process.exitCode=2;
} catch(error){
  failure={error};
  throw error;
} finally{await finishPublicationLock(release,failure);}
