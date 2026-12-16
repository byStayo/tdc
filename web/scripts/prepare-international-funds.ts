import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { collectInternationalFunds, loadInternationalFunds, verifyInternationalOriginals } from "../lib/consensus/international-equity-source.ts";
import { validateInternationalFunds } from "../lib/consensus/international-equity.ts";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--free-only")) throw Error("Expected [--free-only]");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "international-equities");
let failure;
try {
  const signal = await (args.length ? collectInternationalFunds(root) : loadInternationalFunds(root));
  const cutoff = new Date().toISOString();
  validateInternationalFunds([signal], cutoff);
  await verifyInternationalOriginals(root, [signal], cutoff);
  console.log(JSON.stringify({status: signal.status, observedAt: signal.source.observedAt,
    retrievedAt: signal.source.retrievedAt, receipt: signal.source.sha256, summary: signal.summary, metrics: signal.metrics}));
} catch (error) {
  failure = {error};
  throw error;
} finally {
  await finishPublicationLock(release, failure);
}
