import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { marketParquetDailyPolicy } from "../lib/consensus/marketparquet-daily.ts";
import { readPrivatePriceQueue } from "../lib/consensus/private-price-queue.ts";
import { prepareArchiveControls } from "../lib/consensus/private-archive-controls.ts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--capture"))
  throw Error("Usage: npm run consensus:prepare-archive-controls -- [--capture]");
const root = fileURLToPath(new URL("../", import.meta.url));
const capture = args[0] === "--capture";
const unlock = capture ? await acquirePublicationLock(root, "archive-price-controls") : null;
let failure: { error: unknown } | undefined;
try {
  const policy = await marketParquetDailyPolicy(root);
  if (policy?.control !== "market-history") throw Error("Missing independent source registration");
  const queue = await readPrivatePriceQueue(root, new Date().toISOString(), policy.registeredAt);
  const report = await prepareArchiveControls(root, queue, capture);
  console.log(JSON.stringify({ edition: queue.edition, scope: "independent references only", ...report }));
  if (report.verified !== report.jobs.length) process.exitCode = 2;
} catch (error) {
  failure = { error };
  console.error("Recheck the registered source, latest edition and evaluation ledger.");
  process.exitCode = 2;
} finally {
  if (unlock) await finishPublicationLock(unlock, failure);
}
