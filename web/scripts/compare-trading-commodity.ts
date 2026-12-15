import { join } from "node:path";
import { digest } from "../lib/consensus/history.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { checkDatedDelivery } from "../lib/consensus/trading-commodity-delivery.ts";
import { checkTradingCommodity } from "../lib/consensus/trading-commodity.ts";
import { compareArcaHistory } from "../lib/consensus/trading-commodity-cta.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const record = args.at(-1) === "--record";
if (record) args.pop();
const collect = args.at(-1) === "--collect";
if (collect) args.pop();
const date = args.length === 2 && /^\d{4}-\d\d-\d\d$/.test(args[1]);
const delivery = args[0] === "--delivery" && (args.length === 1 || (date && !collect));
const cta = args[0] === "--cta" && date;
if ((record && !cta) || (args.length && !delivery && !cta))
  throw Error("Expected [--collect], --delivery [YYYY-MM-DD | --collect], or --cta YYYY-MM-DD [--collect] [--record]");
const release = collect || record || delivery ? await acquirePublicationLock(root, "free-ETF-source-review") : null;
let failure;
try {
  const result = delivery ? await checkDatedDelivery(root, collect, undefined, args[1])
    : cta ? await compareArcaHistory(root, args[1], collect) : await checkTradingCommodity(root, collect);
  if (record) {
    const file = join(root, ".consensus/private-trading-commodity/cta", args[1] + ".json");
    const data = { fields: result, sha256: digest(result) };
    const current = await readResearchReceipt(file);
    if (current && digest(current) !== digest(data)) throw Error("The stored listing comparison changed");
    if (!current) await durableJSON(file, data, true);
  }
  console.log(JSON.stringify(result));
  if (delivery && "review" in result && result.review) process.exitCode = 2;
} catch (error) {
  failure = { error };
  throw error;
} finally {
  if (release) await finishPublicationLock(release, failure);
}
