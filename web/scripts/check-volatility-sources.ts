import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { latestFirstRateSession } from "../lib/consensus/firstrate.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import {clearanceMessage,referenceForPublisher} from "../lib/consensus/cboe-website-access.ts";
import { collectMarketHistoryVolatility, volatilityDisagreement } from "../lib/consensus/market-history-volatility.ts";

const flags = process.argv.slice(2);
const refresh = flags.length === 1 && flags[0] === "--refresh";
if (flags.length && !refresh) throw Error("Usage: check-volatility-sources.ts [--refresh]");
const root = fileURLToPath(new URL("../", import.meta.url));
const directory = join(root, ".consensus/private-volatility-indices");
const release = await acquirePublicationLock(root, "volatility-source-review");
try {
  const approved=referenceForPublisher("index-history",fetch);
  if(refresh && !approved)throw Error(clearanceMessage);
  const signals = refresh ? await collectMarketHistoryVolatility(approved, directory) : null;
  const asOf = new Date().toISOString(), session = latestFirstRateSession(asOf);
  const symbols = ["VIX", "VIX9D", "VIX3M", "VXN", "RVX", "VXD", "VXTLT"] as const;
  const inspections = await Promise.all(symbols.map(symbol => volatilityDisagreement(directory, symbol, session, asOf)));
  const differences = inspections.filter(Boolean);
  const current = signals?.map(s => ({ id: s.id, observedAt: s.source.observedAt, status: s.status, reason: s.failureKind })) ?? null;
  console.log(JSON.stringify({ asOf, session, mode: refresh ? "refresh" : "saved-disagreements-only", current, differences }));
  if (differences.length || current?.some(s => s.observedAt !== session || s.status !== "available")) process.exitCode = 2;
} finally { await finishPublicationLock(release); }
