/** No network, text, identifiers or post-launch labels. */
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableJSON } from "../lib/publication-storage.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { digest } from "../lib/consensus/history.ts";
import { folder, reviewShared } from "../lib/consensus/x-shared-study.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
if (process.argv.length !== 2) throw Error("The original X attention comparison accepts no arguments");
const release = await acquirePublicationLock(root, "x-shared");
let failure;
try {
  const path = join(folder(root), "comparison.json");
  const existing = await readResearchReceipt(path);
  const report = await reviewShared(root);
  const saved = {report,sha256:digest(report)};
  if (!existing) await durableJSON(path,saved,true);
  if (!isDeepStrictEqual(await readResearchReceipt(path),saved)) throw Error("Different prior X comparison");
  const {results,...summary} = report.summary;
  console.log(JSON.stringify({attribution:"TwitterAPI.io, X Cashtag Mentions 2024–2026, CC BY 4.0",
    ...summary,sha256:saved.sha256,checks:results.map(r=>({fund:r.fund,hits:r.hits,brier:r.brier,
      raw:r.comparisons[0].hits,rawBrier:r.comparisons[0].brier,pass:r.pass}))},null,2));
} catch (error) {
  failure = {error};
  throw error;
} finally {
  await finishPublicationLock(release,failure);
}
