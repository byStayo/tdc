import { collectMorningDistributions, readMorningDistributions } from "../lib/consensus/morning-distribution-source.ts";
import { measuredSentiSense } from "../lib/consensus/sentisense-usage.ts";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { readMorningTape, verifyMorningTape } from "../lib/consensus/morning-tape-source.ts";
import { readPriorHours, verifyPriorHours } from "../lib/consensus/prior-hour-source.ts";
import { priorHourSignals } from "../lib/consensus/prior-hours.ts";
import { prepareReviewedMorningTape } from "../lib/consensus/morning-tape-review.ts";
import { replaceMorningTape } from "../lib/consensus/morning-tape.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--free-only")) throw Error("Expected [--free-only]");
const release = await acquirePublicationLock(root, "morning-tape");
let failure;
try {
  const report = args.length ? await prepareReviewedMorningTape(root, { scheduled: false, receive: measuredSentiSense(root).receive }) : null;
  const openingIssuers = args.length ? await collectMorningDistributions(root) : [];
  const at = new Date().toISOString();
  const { funds, invalid } = await readMorningTape(root, at);
  const hours = await readPriorHours(root, at);
  const counts = priorHourSignals(hours.rows, at);
  for (const signal of counts) validateSourceCitation(signal.source.url);
  await verifyPriorHours(root, { signals: counts, issuedAt: at, cutoff: at });
  const signals = replaceMorningTape([], funds, at);
  for (const signal of signals) validateSourceCitation(signal.source.url);
  await verifyMorningTape(root, { signals, issuedAt: at, cutoff: at });
  const cashComparisons = await readMorningDistributions(root, { signals, issuedAt: at, cutoff: at });
  console.log(JSON.stringify({
    priorHours: { session: hours.rows[0]?.session, regular: hours.rows.map(r => r.fund),
      before: hours.rows.filter(r => r.before !== null).map(r => r.fund), invalid: hours.invalid },
    openingIssuers, cashComparisons: cashComparisons.map(d => d.fund), report, checkedAt: at, matched: funds.map(s => s.instruments[0]), invalid,
    market: signals.some(s => s.status === "available" && s.instruments.includes("MARKET"))
  }));
  if (invalid.length || hours.invalid.length || openingIssuers.some(d => d.status === "needs_review") ||
      (funds.length !== 5 && report?.status !== "outside_window")) process.exitCode = 2;
} catch {
  failure = { error: new Error("Early trading source review failed. Check the private receipts and previous daily close.") };
  throw failure.error;
} finally { await finishPublicationLock(release, failure); }
