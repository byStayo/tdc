/** Owner-only measurement check. Never fetches prices or changes ballots. */
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { readPairs } from "../lib/consensus/paired-flow-source.ts";
import { checkFilings } from "../lib/consensus/private-pair-filings.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--capture"))
  throw Error("Usage: consensus:pair-filings [-- --capture]");
const release = await acquirePublicationLock(root, "pair-flow-filings");
let failure;
try {
  const packet = await readPairs(root, "prelaunch", new Date().toISOString());
  if (!packet) throw Error("The original computed ETFIQ history is required");
  const { reviewed, verifiedAt, report } = await checkFilings(root, packet, !!args.length);
  console.log(JSON.stringify({ reviewed, verifiedAt, ...report }, null, 2));
  if (!reviewed || [report.funds, report.pairs].some(r =>
    r.roundingMatches !== r.expected || r.sameSign !== r.expected)) process.exitCode = 2;
} catch (error) {
  failure = { error };
  throw error;
} finally {
  await finishPublicationLock(release, failure);
}
