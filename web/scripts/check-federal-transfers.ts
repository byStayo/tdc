import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { collectFederalTransfers, loadFederalTransfers } from "../lib/consensus/federal-transfer-source.ts";
import { validateFederalTransfers } from "../lib/consensus/federal-transfers.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";

const args = process.argv.slice(2);
if (args.length > 1 || args.length && args[0] !== "--capture") throw Error("Use only [--capture]");
const root = fileURLToPath(new URL("../", import.meta.url));
const lock = await acquirePublicationLock(root, "federal-retirement-transfers");
let failure;
try {
  const row = args.length ? await collectFederalTransfers(root) : await loadFederalTransfers(root, new Date().toISOString());
  if (!row) {
    console.log(JSON.stringify({ status: "no_daily_check" }));
    process.exitCode = 2;
  } else {
    validateFederalTransfers([row], new Date().toISOString());
    validateSourceCitation(row.source.url);
    console.log(JSON.stringify({
      status: "verified", directoryUpdated: row.source.vintageAt, observed: row.source.observedAt,
      checked: row.source.retrievedAt, months: row.series.length, combinedUSDMillions: row.series.map(x => x.value),
      totalUSDMillions: row.series.reduce((total, r) => total + r.value, 0), sha256: row.source.sha256
    }));
  }
} catch (error) {
  failure = { error: error instanceof Error ? error : Error("Federal transfer comparison failed") };
  throw failure.error;
} finally { await finishPublicationLock(lock, failure); }
