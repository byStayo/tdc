import { fileURLToPath } from "node:url";
import { marketParquetDailyPolicy } from "../lib/consensus/marketparquet-daily.ts";
import { reviewPrivatePriceQueue } from "../lib/consensus/private-price-queue.ts";

if (process.argv.length !== 2) throw Error("Use consensus:price-plan without arguments");
const root = fileURLToPath(new URL("../", import.meta.url));
const registered = await marketParquetDailyPolicy(root);
const { edition, asOf, evaluatedAt, settled, due, future, atBell, calendar, windows } =
  await reviewPrivatePriceQueue(root, new Date().toISOString(), registered?.registeredAt ?? null);
console.log(JSON.stringify({ edition, asOf, evaluatedAt, settled, due: due + atBell, future: future - atBell, atBell, calendar, plan: windows }));
if (!windows && due + atBell > 0) process.exitCode = 2;
