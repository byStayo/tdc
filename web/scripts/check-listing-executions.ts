import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { reviewListingWindow } from "../lib/consensus/listing-comparison.ts";

const [from, through, cutoff, flag, ...extra] = process.argv.slice(2);
if (!from || !through || !cutoff || !Number.isFinite(Date.parse(cutoff)) || new Date(cutoff).toISOString() !== cutoff ||
    cutoff > new Date().toISOString() || (flag !== undefined && flag !== "--capture") || extra.length)
  throw Error("Use FROM THROUGH DAILY_RECEIPT_CUTOFF_ISO [--capture]. Offline by default.");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "listing-execution-replay");
try {
  const result = await reviewListingWindow(root, {from,through}, { dailyCutoff: cutoff, live: flag === "--capture" });
  console.log(JSON.stringify(result));
  if (result.unavailable.length || result.executions.some(r => r.directionDifferences.length || r.closeDifferences.length) ||
      !("tltComparison" in result) || result.tltComparison?.status !== "compared" || result.tltComparison.differentEndDates?.length)
    process.exitCode = 2;
} finally { await finishPublicationLock(release); }
