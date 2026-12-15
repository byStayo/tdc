import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { collectRegionalTrends, loadRegionalTrends, verifyRegionalOriginals } from "../lib/consensus/international-trend-source.ts";
import { validateInternationalFunds } from "../lib/consensus/international-equity.ts";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--free-only")) throw Error("Expected [--free-only]");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "international-trends");
let failure;
try {
  const signal = await (args.length ? collectRegionalTrends(root) : loadRegionalTrends(root));
  const cutoff = new Date().toISOString();
  validateInternationalFunds([signal], cutoff);
  await verifyRegionalOriginals(root, [signal], cutoff);
  console.log(JSON.stringify({status: signal.status, observedAt: signal.source.observedAt,
    retrievedAt: signal.source.retrievedAt, receipt: signal.source.sha256, summary: signal.summary, metrics: signal.metrics}));
} catch (error) {
  failure = {error};
  throw error;
} finally {
  await finishPublicationLock(release, failure);
}
