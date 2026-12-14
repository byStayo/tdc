import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { digest, verifyPublicationTree } from "../lib/consensus/history.ts";
import { boundary } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { checkHedgePanel, evaluateHedges } from "../lib/consensus/hedge-study.ts";
import { verifiedHedgeFiles } from "../lib/consensus/private-futures-status.ts";
import { hedgeFolder, prepareHedges } from "../lib/consensus/hedge-sources.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

const root = fileURLToPath(new URL("../",import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !["--inputs","--seal"].includes(args[0])))
  throw Error("Use --inputs for input verification, --seal for deterministic recovery or no flag for replay");

async function run() {
  const {history} = await verifyPublicationTree(root);
  if (history[0]?.issuedAt !== boundary) throw Error("Different public launch boundary");
  const folder = join(root, hedgeFolder);
  await durableDirectory(folder, 0o700);
  const save = async (name: "inputs" | "comparison" | "predictions", value: unknown, allow: boolean) => {
    const path = join(folder, name+".json");
    const received = await readResearchReceipt<unknown>(path);
    if (received !== null) {
      if (!isDeepStrictEqual(value,received)) throw Error("Different sealed study file " + name);
    } else if (allow) {
      const checksum = createHash("sha256").update(JSON.stringify(value,null,2)+"\n").digest("hex");
      if (checksum !== verifiedHedgeFiles[`${name}.json`]) throw Error("Different historical output " + name);
      await durableJSON(path,value,true);
    }
    else throw Error("Missing sealed study file " + name);
  };
  // The first capture predates evaluation. Missing originals must be restored
  // from that capture. Revised downloads cannot reproduce its retrieval clocks.
  const panel = await prepareHedges(root, false);
  checkHedgePanel(panel);
  await save("inputs",panel,false);
  execFileSync("python3",["-B","scripts/verify-hedge-positions.py","--inputs"],
    {cwd:root,stdio:["ignore","inherit","inherit"],timeout:120000});
  if (args[0] === "--inputs") return { status:"inputs_verified", dates:panel.inputs.length, hash:panel.manifest.inputs };
  const {summary,details} = await evaluateHedges(root,panel);
  await save("predictions",details,args[0] === "--seal");
  await save("comparison",summary,args[0] === "--seal");
  return {status:"private_historical_comparison",hash:digest(summary),eligibleForPromotion:false,
    results:summary.results.map(({fund,hits,brier,controls,pass})=>({fund,hits,brier,controls,pass}))};
}

const release = await acquirePublicationLock(root,"private-prelaunch-hedges");
let failure;
try { console.log(JSON.stringify(await run())); }
catch (error) { failure={error}; throw error; }
finally { await finishPublicationLock(release,failure); }
