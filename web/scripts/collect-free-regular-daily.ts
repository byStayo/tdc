import { fileURLToPath } from "node:url";
import { collectFreeRegularDaily, compareFreeRegularDaily, loadFreeRegularDaily } from "../lib/consensus/free-regular-daily.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--cached-only"))
  throw Error("Usage: collect-free-regular-daily.ts [--cached-only]");
const release = await acquirePublicationLock(root, "private-keyless-daily-check");
try {
  const {session, rows} = await (args.length ? loadFreeRegularDaily(root) : collectFreeRegularDaily(root));
  const comparisons = await compareFreeRegularDaily(root);
  console.log(JSON.stringify({session, funds: rows.length, observations: comparisons.reduce((n,r) => n + r.count, 0),
    basis: "raw", dividends: "not included", comparisons, publicSettlement: false}));
} finally { await finishPublicationLock(release); }
