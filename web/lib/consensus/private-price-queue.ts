import { reviewPriceWindows } from "./private-price-windows.ts";
import { readFile } from "node:fs/promises";
import { pendingDistribution, startDistributionReview } from "./private-distributions.ts";
import { join } from "node:path";
import { EXCHANGE_CALENDAR, REVIEWED_EXCHANGE_THROUGH, availableExchangeSessions, exchangeSession } from "./exchange-calendar.ts";
import { outcomeWindowSessions } from "./evaluation.ts";
import { digest } from "./history.ts";
import { kibotChoiceSummary } from "./kibot-owner.ts";
import { isFullKibotSession } from "./kibot.ts";
import { kibotPrimaryPolicy, kibotSelectedTarget, type PrimaryPolicy } from "./kibot-eod-primary.ts";
import { ETF_SYMBOLS } from "./marketparquet.ts";
import { EVALUATION_RELEASE_STATE, PUBLIC_OUTCOME_INDEX, validateOutcomeIndex } from "./outcome-ledger.ts";
import type { PerformanceReport } from "./performance-types.ts";
import { HORIZONS, type HistoryEntry } from "./types.ts";

type Fund = typeof ETF_SYMBOLS[number];
type Job = { symbol: Fund; day: string; editions: number };
const performancePath = "lib/consensus/performance.json";
const instant = (s: string) => typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;

// This plan is blind to market prices and to the direction or accuracy of any
// forecast. Only the calendar and the unresolved identity of an issued target
// can prioritize an independent check. A job can never approve a settlement.
export function planPrivatePrices(
  history: HistoryEntry[], settled: unknown, performance: Pick<PerformanceReport, "generatedAt" | "pending" | "engineVersion">,
  asOf: string, registeredAt: string | null, primary: PrimaryPolicy | null, edition?: string,
) {
  const current = history.at(-1);
  if (!current || (edition !== undefined && current.id !== edition) || !instant(asOf) ||
    !instant(performance.generatedAt) || performance.generatedAt > asOf || performance.generatedAt < current.issuedAt ||
    current.engineVersion !== performance.engineVersion || !Array.isArray(performance.pending) ||
    (registeredAt !== null && (!instant(registeredAt) || registeredAt > asOf)))
    throw Error("Unverified price queue clock or edition");
  const issues = new Map<string, HistoryEntry>();
  for (const [index, h] of history.entries()) {
    if (!instant(h.issuedAt) || h.id !== h.issuedAt.replace(/[:.]/g, "-") ||
      !/^[a-f0-9]{64}$/.test(h.sha256) || !/^consensus-rules-\d+\.\d+\.\d+$/.test(h.engineVersion) ||
      (index > 0 && history[index - 1].issuedAt >= h.issuedAt))
      throw Error("Invalid issue for the price queue");
    issues.set(h.id, h);
  }
  const seen = new Set<string>();
  function issued(id: string, symbol: string, term: string) {
    const entry = issues.get(id), key = [id, symbol, term].join("/");
    const fund = ETF_SYMBOLS.find(x => x === symbol), horizon = HORIZONS.find(x => x === term);
    if (!entry || !fund || !horizon || seen.has(key)) throw Error("Unknown or duplicate price target");
    seen.add(key);
    return { entry, fund, horizon };
  }
  validateOutcomeIndex(settled);
  for (const item of settled) {
    if (issued(item.snapshotId, item.instrument, item.horizon).entry.engineVersion !== item.engineVersion)
      throw Error("Settled price target differs from the edition");
  }
  const dates = availableExchangeSessions(EXCHANGE_CALENDAR.from, REVIEWED_EXCHANGE_THROUGH);
  const summary = ETF_SYMBOLS.map(symbol => ({ symbol, short: 0, longer: 0, subscriber: 0, prior: 0, archive: 0 }));
  const jobs = new Map<string, Job>();
  const distributions = startDistributionReview(asOf);
  let future = 0, calendar = 0, due = 0, atBell = 0;
  for (const item of performance.pending) {
    const { entry, fund, horizon } = issued(item.snapshotId, item.instrument, item.horizon);
    const days = outcomeWindowSessions(entry.issuedAt, horizon, dates);
    if (!days.length) { calendar++; continue; }
    const sessions = days.map(day => exchangeSession(day)!);
    // Display the same exit clock as the outcome audit, while keeping every
    // collection job strictly after the close.
    const closeAt = sessions.at(-1)!.closeAt;
    if (closeAt === asOf) atBell++;
    const elapsed = closeAt < asOf;
    pendingDistribution(distributions, fund, days, elapsed);
    if (!elapsed) { future++; continue; }
    const row = summary.find(r => r.symbol === fund)!;
    due++;
    if (sessions.some(s => !isFullKibotSession(s.openAt, s.closeAt))) { row.short++; continue; }
    if (horizon !== "daily") { row.longer++; continue; }
    if (kibotSelectedTarget(primary, entry.issuedAt, horizon)) { row.subscriber++; continue; }
    if (!registeredAt || registeredAt >= sessions[0].openAt) { row.prior++; continue; }
    row.archive++;
    const key = [fund, days[0]].join("/");
    const job = jobs.get(key) ?? { symbol: fund, day: days[0], editions: 0 };
    job.editions++; jobs.set(key, job);
  }
  if (seen.size !== history.length * ETF_SYMBOLS.length * HORIZONS.length ||
    seen.size !== settled.length + due + future + calendar) throw Error("Incomplete price target ledger");
  const ready = [...jobs.values()].sort((a, b) => b.day.localeCompare(a.day) || ETF_SYMBOLS.indexOf(a.symbol) - ETF_SYMBOLS.indexOf(b.symbol));
  const total = (key: "short" | "longer" | "subscriber" | "prior" | "archive") => summary.reduce((s, r) => s + r[key], 0);
  const counts = { short: total("short"), longer: total("longer"), subscriber: total("subscriber"), prior: total("prior"), archive: total("archive") };
  if (Object.values(counts).reduce((a, b) => a + b, 0) !== due || counts.archive !== ready.reduce((s, j) => s + j.editions, 0))
    throw Error("Unaccounted price comparison");
  return {
    edition: current.id, asOf, evaluatedAt: performance.generatedAt, registeredAt, targets: seen.size,
    settled: settled.length, due, future, atBell, calendar, counts, summary, jobs: ready, distributions,
    dailyChoice: kibotChoiceSummary(primary, asOf)
  };
}

export type PrivatePriceQueue = ReturnType<typeof planPrivatePrices>;
async function priceInventory(root: string, asOf: string, registeredAt: string | null, edition?: string) {
  const data = async (path: string) => JSON.parse(await readFile(join(root, path), "utf8"));
  const before = await data(EVALUATION_RELEASE_STATE);
  const [index, settled, performance, primary] = await Promise.all([data("public/consensus/index.json"), data(PUBLIC_OUTCOME_INDEX),
  data(performancePath), kibotPrimaryPolicy(root)]);
  if (before.schemaVersion !== 1 || before.status !== "complete" || before.hashes?.[PUBLIC_OUTCOME_INDEX] !== digest(settled) ||
    before.hashes?.[performancePath] !== digest(performance) || digest(before) !== digest(await data(EVALUATION_RELEASE_STATE)))
    throw Error("The settlement inventory changed during review");
  return { queue: planPrivatePrices(index, settled, performance, asOf, registeredAt, primary, edition), index, performance };
}

export async function readPrivatePriceQueue(root: string, asOf: string, registeredAt: string | null, edition?: string) {
  return (await priceInventory(root, asOf, registeredAt, edition)).queue;
}

// The display calculation never changes eligibility or collection order.
export async function reviewPrivatePriceQueue(root: string, asOf: string, registeredAt: string | null, edition?: string) {
  const { queue, index, performance } = await priceInventory(root, asOf, registeredAt, edition);
  return { ...queue, windows: reviewPriceWindows(index, performance, asOf, queue.due + queue.atBell) };
}

// Intersect the existing ordered calendar with actual unresolved daily jobs.
// No priority can add a date to the registered calendar, override a different
// preselected source, cause an early close to pass, or increase a request cap.
export function pendingDailyComparisons(days: string[], queue: PrivatePriceQueue, symbol: Fund) {
  const wanted = new Set(queue.jobs.filter(r => r.symbol === symbol).map(r => r.day));
  return days.filter(day => wanted.has(day));
}
