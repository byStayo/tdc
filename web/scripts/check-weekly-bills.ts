import { fileURLToPath } from "node:url";
import { acquirePublicationLock,finishPublicationLock } from "../lib/publication-lock.ts";
import { TREASURY_ANNOUNCED } from "../lib/consensus/auction-dispersion-source.ts";
import { publicText } from "../lib/consensus/public-source.ts";
import { collectBillShares, billShares } from "../lib/consensus/weekly-bill-source.ts";

const root = fileURLToPath(new URL("../",import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--capture")) throw Error("Expected [--capture]");
const lock = args.length ? await acquirePublicationLock(root,"weekly-bill-shares") : null;
let failure;
try {
  const captured = lock ? await collectBillShares(root, await publicText(TREASURY_ANNOUNCED)) : undefined;
  const data = await billShares(root,new Date().toISOString());
  if (captured && JSON.stringify(data)!==JSON.stringify(captured)) throw Error("Weekly auction replay changed");
  if (!data) {
    console.log(JSON.stringify({status:"no_recent_sale"}));
    process.exitCode=2;
  } else {
    console.log(JSON.stringify({status:"verified",date:data.date,retrievedAt:data.retrievedAt,sales:data.readings.length*5,
      changes:data.readings.map(r=>({term:r.term,sharePct:+r.percent.toFixed(4),referencePct:+r.priorGeometricMean.toFixed(4)})),
      changePct:+(100*Math.expm1(data.participation)).toFixed(4),vote:false}));
  }
} catch (error) {
  failure={error};
  throw error;
} finally {
  if (lock) await finishPublicationLock(lock,failure);
}
