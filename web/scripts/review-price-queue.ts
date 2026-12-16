import { fileURLToPath } from "node:url";
import { marketParquetDailyPolicy } from "../lib/consensus/marketparquet-daily.ts";
import { reviewPrivatePriceQueue } from "../lib/consensus/private-price-queue.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";

const trials = process.argv.length === 3 && process.argv[2] === "--trials";
if (process.argv.length !== 2 && !trials) throw Error("Usage: consensus:price-plan [--trials]");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = trials ? await acquirePublicationLock(root, "price-trials") : null;
let failure;
try {
  const registered = await marketParquetDailyPolicy(root);
  const queue = await reviewPrivatePriceQueue(root, new Date().toISOString(), registered?.registeredAt ?? null);
  const { edition, asOf, evaluatedAt, settled, due, future, atBell, calendar, windows } = queue;
  const summary = { edition, asOf, evaluatedAt, settled, due: due + atBell, future: future - atBell, atBell, calendar };
  if (trials) {
    const { dailyRuleBoard } = await import("../lib/consensus/daily-rule-board.ts");
    const { openingPriceReview } = await import("../lib/consensus/trial-price-impact.ts");
    const rules = await dailyRuleBoard(root, edition, asOf);
    const { impact } = await openingPriceReview(root, rules, queue);
    console.log(JSON.stringify({ ...summary, impact }));
    if (impact === "review") process.exitCode = 2;
  } else {
    console.log(JSON.stringify({ ...summary, plan: windows }));
    if (!windows && due + atBell > 0) process.exitCode = 2;
  }
} catch (error) {
  failure = { error };
  throw error;
} finally {
  if (release) await finishPublicationLock(release, failure);
}
