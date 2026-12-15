import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { loadDisclosureCounts, prepareDisclosureCounts } from "../lib/consensus/fund-current-report-source.ts";
import { validateDisclosureCounts } from "../lib/consensus/fund-current-reports.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--capture"))
  throw Error("Usage: consensus:fund-current-reports [-- --capture]");
const release = await acquirePublicationLock(root, "fund-current-reports");
let failure;
try {
  const signals = args.length ? await prepareDisclosureCounts(root) :
    await loadDisclosureCounts(root, new Date().toISOString());
  const at = new Date().toISOString();
  validateDisclosureCounts(signals, at, at);
  console.log(JSON.stringify({verifiedAt: signals[0]?.source.retrievedAt, proof: signals[0]?.source.sha256,
    funds: signals.map(s => ({fund: s.instruments[0], holdings: s.metrics[0].date, eligible: s.metrics[0].value,
      percent: s.metrics[1].value, windows: s.series}))}));
  if (signals.length !== 4) process.exitCode = 2;
} catch (error) {
  failure = {error};
  throw error;
} finally {
  await finishPublicationLock(release, failure);
}
