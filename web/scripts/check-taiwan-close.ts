import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { prepareTaiwanClose, verifyTaiwanClose } from "../lib/consensus/taiwan-close-source.ts";
import { collectTaiwan } from "../lib/consensus/taiwan.ts";
import { publicText } from "../lib/consensus/public-source.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || args.length && args[0] !== "--compare-live") throw Error("Expected [--compare-live]");
const release = await acquirePublicationLock(root, "taiwan-close");
let failure;
try {
  const report = await prepareTaiwanClose(root);
  if (args.length && report.status === "confirmed") {
    const api = await collectTaiwan(publicText);
    const comparison = await verifyTaiwanClose(root, api, new Date().toISOString());
    console.log(JSON.stringify({
      report, comparison,
      api: api.map(s => ({ id: s.id, status: s.status, date: s.source.observedAt, received: s.source.retrievedAt }))
    }));
    if (comparison.status !== "matched") process.exitCode = 2;
  } else console.log(JSON.stringify(report));
} catch (error) { failure = { error }; throw error; }
finally { await finishPublicationLock(release, failure); }
