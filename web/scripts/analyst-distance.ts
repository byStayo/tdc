import { fileURLToPath } from "node:url";
import { acquirePublicationLock,finishPublicationLock } from "../lib/publication-lock.ts";
import { distanceWindow } from "../lib/consensus/analyst-distance.ts";
import { prepareDistances,readDistances } from "../lib/consensus/analyst-distance-source.ts";

const args=process.argv.slice(2);
if (args.length>1 || (args.length && args[0]!=="--free-only"))
  throw Error("Usage: npm run consensus:analyst-distance -- [--free-only]");
const root=fileURLToPath(new URL("../",import.meta.url));
const unlock=await acquirePublicationLock(root,"analyst-distance");
let failure;
try {
  const capture=args.length ? await prepareDistances(root) : undefined;
  const asOf=new Date().toISOString();
  const signals=await readDistances(root,asOf);
  const w=distanceWindow(asOf);
  const result=signals.map(s=>({fund:s.instruments[0],holdings:s.metrics[5].date,
    companies:s.metrics[5].value,latest:s.metrics[3].date,firms:s.metrics[3].value,pairs:s.metrics[4].value,
    wider:s.metrics[0].value,narrower:s.metrics[1].value,tied:s.metrics[2].value}));
  console.log(JSON.stringify({capture,asOf,from:w?.from,through:w?.through,expires:w?.expires,result}));
  if (signals.length!==4) process.exitCode=2;
} catch(error) {
  failure={error};
  console.error("Analyst source review required. Preserve the originals and verify the SEC membership and market dates.");
  process.exitCode=2;
} finally { await finishPublicationLock(unlock,failure); }
