import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { reviewCtaWindow } from "../lib/consensus/cta-prior-window.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const [through,action,...extra]=process.argv.slice(2);
if (!through || extra.length || (action && action!=="--fill"))
  throw Error("Usage: consensus:check-cta-prior -- LAST_REPORT_DATE [--fill]");
const unlock=await acquirePublicationLock(root,"check-cta-prior-window");
let failure;
try {
  const result=await reviewCtaWindow(root,action?"fill":"offline",through);
  console.log(JSON.stringify(result));
  if (result.status!=="checked") process.exitCode=2;
} catch(error){
  failure={error};
  throw error;
} finally { await finishPublicationLock(unlock,failure); }
