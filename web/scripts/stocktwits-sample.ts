import { fileURLToPath } from "node:url";
import { checkFixedTone } from "../lib/consensus/private-social-status.ts";
import { privateStocktwitsSample } from "../lib/consensus/stocktwits.ts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--collect"))
  throw Error("Usage: npm run consensus:stocktwits-sample [-- --collect]");
const root = fileURLToPath(new URL("../", import.meta.url));
if (args.length) {
  const result = await privateStocktwitsSample(root);
  console.log(JSON.stringify(result));
  if (result.status !== "ok") process.exitCode = 2;
} else {
  const result = await checkFixedTone(root);
  console.log(JSON.stringify(result ?? { status: "no_current_comparison" }));
  if (!result) process.exitCode = 2;
}
