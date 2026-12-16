/** Four optional anonymous reads. The offline route accepts only a private pipe. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { compareFiveDownloads, prepareEarlierComparisons } from "../lib/consensus/trading-commodity-agreement.ts";
const root = fileURLToPath(new URL("../", import.meta.url));
if (process.argv.length !== 3) throw Error("Choose one source comparison mode");
if (process.argv[2] === "--prepare") {
  const release = await acquirePublicationLock(root, "earlier-plover-summary");
  let failure;
  try { console.log(JSON.stringify(await prepareEarlierComparisons(root))); }
  catch (error) { failure = { error }; throw error; }
  finally { await finishPublicationLock(release, failure); }
} else if (process.argv[2] === "--private-pipe" && !process.stdin.isTTY) {
  try {
    const data = readFileSync(0);
    if (data.length > 32768) throw Error("Limit");
    const report = await compareFiveDownloads(root, JSON.parse(data.toString("utf8")));
    console.log(JSON.stringify(report));
  } catch { console.error("Private five-fund daily comparison failed"); process.exitCode = 1; }
} else throw Error("Use the private comparison reader");
