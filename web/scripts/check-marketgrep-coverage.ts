import { fileURLToPath } from "node:url";
import { captureWsbCheck, wsbHistory, wsbTerms } from "../lib/consensus/marketgrep-coverage.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
if (process.argv.length !== 2) throw Error("No parameters expected");
try {
  const status = await captureWsbCheck(root);
  console.log(JSON.stringify({ ...status, attribution: "MarketGrep (marketgrep.com)", source: wsbHistory, terms: wsbTerms }));
  if (!status.complete) process.exitCode = 2;
} catch {
  // A provider error must not echo a response, narrative, URL parameters or posts.
  console.error("MarketGrep WSB report check failed. Check the lock, numeric data licence, timestamps and response shape.");
  process.exitCode = 1;
}
