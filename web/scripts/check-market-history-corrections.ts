import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { reviewMarketHistoryCorrections } from "../lib/consensus/market-history-corrections.ts";

const [from, through, option, ...extra] = process.argv.slice(2);
if (!from || !through || extra.length || (option !== undefined && option !== "--capture" && !option.startsWith("--as-of=")))
  throw Error("Use FROM THROUGH [--capture | --as-of=ISO]. Replay is offline by default.");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "market-history-corrections");
try {
  const report = await reviewMarketHistoryCorrections(root, { from, through },
    { live: option === "--capture", asOf: option?.startsWith("--as-of=") ? option.slice(8) : undefined });
  console.log(JSON.stringify(report));
  if (report.reviewNeeded) process.exitCode = 2;
} catch {
  console.error("Cannot verify the five-fund corrections log and its daily receipt.");
  process.exitCode = 1;
} finally { await finishPublicationLock(release); }
