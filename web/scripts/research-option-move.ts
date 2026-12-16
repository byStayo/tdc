import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { verifyPublicationTree } from "../lib/consensus/history.ts";
import { boundary } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { optionMovePin } from "../lib/consensus/private-option-move.ts";
import { optionMoveInputs } from "../lib/consensus/option-move-inputs.ts";
import { evaluateOptionMove, optionMoveDirectory, optionMovePolicy } from "../lib/consensus/option-move-test.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

const root = fileURLToPath(new URL("../",import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0]!=="--seal"))
  throw Error("Use --seal to record the original comparison or no flag for replay");
async function run() {
  const policy = await readFile(join(root,"docs/OPTION_MOVE_TEST.md"));
  if (createHash("sha256").update(policy).digest("hex")!==optionMovePolicy) throw Error("Different options policy");
  const {history} = await verifyPublicationTree(root);
  if (history[0]?.issuedAt !== boundary) throw Error("Different public launch boundary");
  const panel = await optionMoveInputs(root);
  const result = await evaluateOptionMove(root,panel);
  const folder = join(root,optionMoveDirectory);
  const path = join(folder,"comparison.json");
  const hash = createHash("sha256").update(JSON.stringify(result,null,2)+"\n").digest("hex");
  if (hash!==optionMovePin) throw Error("Different independently verified result");
  const existing = await readResearchReceipt<unknown>(path);
  if (existing===null && args[0]==="--seal") {
    await durableDirectory(folder,0o700);
    await durableJSON(path,result,true);
  } else if (!isDeepStrictEqual(existing,result)) throw Error("Missing or different historical comparison");
  return {hash,eligibleForPromotion:false,results:result.results.map(({fund,test})=>({fund, calls:test.calls,
    correct:test.correct, controls:test.controls.map(v=>v.hits), pass:test.pass}))};
}

const release = await acquirePublicationLock(root,"private-option-move");
let failure;
try { console.log(JSON.stringify(await run())); }
catch (error) { failure={error}; throw error; }
finally { await finishPublicationLock(release,failure); }
