import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { collectTwMargins, loadTwMargins, verifyTwMarginOriginals } from "../lib/consensus/tw-margin-source.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--collect")) throw Error("Usage: review-tw-margin.ts [--collect]");
const release = await acquirePublicationLock(root, "review-tw-margin");
let failure: { error: unknown } | undefined;
try {
  const collection = args.length ? await collectTwMargins(root) : undefined;
  const cutoff = new Date().toISOString();
  const rows = await loadTwMargins(root, cutoff);
  await verifyTwMarginOriginals(root, rows, cutoff);
  const verified = rows.map(row => ({
    fund: row.instruments[0], id: row.id, observed: row.source.observedAt,
    received: row.source.retrievedAt, changePct: row.series[0].value,
  }));
  console.log(JSON.stringify({ collection, cutoff, verified }, null, 2));
  if (rows.length !== 4 || collection?.some(item => item.status !== "checked")) process.exitCode = 2;
} catch (error) {
  failure = { error };
  throw error;
} finally {
  await finishPublicationLock(release, failure);
}
