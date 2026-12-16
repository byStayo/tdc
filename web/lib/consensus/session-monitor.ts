import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { durableJSON } from "../publication-storage.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { collectSessionDirections } from "./regular-direction-collection.ts";
import { collectPriorPremarketEvidence } from "./prior-premarket-evidence.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import { nextPremarketOpen } from "./tlt-premarket-signal.ts";

export type SessionMonitor = {
  checkedAt: string;
  funds: Array<{
    fund: RangeFund;
    regular: null | { session: string; direction: -1 | 0 | 1 };
    premarket: null | { session: string; changePct: number; expiresAt: string };
  }>;
};

const sources = { regular: collectSessionDirections, premarket: collectPriorPremarketEvidence };

function previousSession(at: string) {
  const midnight = Date.parse(newYorkDate(at));
  for (let n = 1; n <= 10; n++) {
    const session = new Date(midnight - n * 86400000).toISOString().slice(0, 10);
    const clock = exchangeSession(session);
    if (clock) return clock;
  }
  throw Error("No reviewed prior session");
}

/** Caller owns the publication lock. The keyless previews each enforce a 15s
 * timeout. One regular request and three sequential premarket requests per
 * fund run concurrently. Wait for both receipt writers before returning. */
export async function collectSessionMonitor(root: string, providers = sources): Promise<SessionMonitor> {
  const [daily, early] = await Promise.allSettled([
    providers.regular(root),
    providers.premarket(root),
  ]);
  const checkedAt = new Date().toISOString();
  const { session, openAt, closeAt } = previousSession(checkedAt);
  const expiresAt = nextPremarketOpen(session);
  const regularRows = daily.status === "fulfilled" && daily.value.session === session ? daily.value.rows : [];
  const premarketRows = early.status === "fulfilled" ? early.value : [];
  // Project explicitly. Never serialize source failures, receipts, timestamps of
  // individual trades, price levels or identifiers into this public surface.
  const funds = RANGE_FUNDS.map(fund => {
    const regular = regularRows.filter(row => row.fund === fund);
    const premarket = premarketRows.filter(row => row.fund === fund);
    const r = regular[0], p = premarket[0];
    return {
      fund,
      regular: regular.length === 1 && r.session === session && r.observedAt === closeAt &&
        rangeInstant(r.retrievedAt) && closeAt <= r.retrievedAt && r.retrievedAt <= checkedAt &&
        [-1, 0, 1].includes(r.direction) ? { session, direction: r.direction } : null,
      premarket: premarket.length === 1 && p.status === "observed" && p.session === session &&
        rangeInstant(p.retrievedAt) && openAt <= p.retrievedAt && p.retrievedAt <= checkedAt &&
        p.expiresAt === expiresAt && checkedAt < expiresAt && Number.isFinite(p.changePct)
        ? { session, changePct: p.changePct, expiresAt } : null,
    };
  });
  return { checkedAt, funds };
}

/** Only the explicit review command stages the tracked file. A partial check
 * stays visible in private preparation while preserving the last full check. */
export async function stageSessionMonitor(root: string, providers = sources) {
  const monitor = await collectSessionMonitor(root, providers);
  if (monitor.funds.some(row => !row.regular || !row.premarket)) return { monitor, staged: false };
  const path = resolve(root, "lib/consensus/monitor-current.json");
  const previous = await readFile(path, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
  if (previous !== null) {
    const last = JSON.parse(previous);
    if (!rangeInstant(last.checkedAt) || last.checkedAt > monitor.checkedAt) throw Error("Invalid monitor chronology");
  }
  await durableJSON(path, monitor);
  return { monitor, staged: true };
}
