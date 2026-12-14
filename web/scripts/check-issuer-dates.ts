import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { reviewIssuerDates } from "../lib/consensus/private-distributions.ts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--capture"))
  throw Error("Usage: npm run consensus:issuer-dates -- [--capture]");
const root = fileURLToPath(new URL("../", import.meta.url));
const collect = args[0] === "--capture";
const unlock = collect ? await acquirePublicationLock(root, "issuer-date-review") : null;
let failure: { error: unknown } | undefined;
try {
  const check = await reviewIssuerDates(root, collect);
  console.log(JSON.stringify(check));
  if (check.status !== "verified") process.exitCode = 2;
} catch (error) {
  failure = { error };
  console.error("Recheck all five issuer originals, cash amounts, ex-dates and pay dates after the close.");
  process.exitCode = 2;
} finally {
  if (unlock) await finishPublicationLock(unlock, failure);
}
