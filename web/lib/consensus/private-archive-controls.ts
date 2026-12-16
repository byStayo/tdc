import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { exchangeSession } from "./exchange-calendar.ts";
import { quarter } from "./distribution-schedule.ts";
import { latestReviewedIssuerClose } from "./private-distributions.ts";
import { ETF_SYMBOLS } from "./marketparquet.ts";
import { StockCatalogueVisit } from "./market-history-preview.ts";
import { ComparisonUnavailable } from "./market-history-price-controls.ts";
import { collectMarketHistoryFundReference, type MarketParquetIssuerCash } from "./marketparquet-market-history.ts";
import type { PrivatePriceQueue } from "./private-price-queue.ts";

type Job = PrivatePriceQueue["jobs"][number];
type State = "verified" | "missing" | "catalogue" | "calendar" | "issuer" | "review" | "deferred";
export type ReferenceReadiness = {
  through: string | null;
  jobs: (Job & { state: State })[];
  verified: number;
  coveredTargets: number;
};
type Reader = typeof collectMarketHistoryFundReference;

// The comparison receives past gross cash by ex-date over a private pipe.
// No private original, amount or price is returned in the status report.
export async function savedArchiveCash(root: string, through: string, asOf: string) {
  const close = exchangeSession(through)?.closeAt;
  if (!close || close >= asOf || through !== latestReviewedIssuerClose(asOf) ||
      new Date(asOf).toISOString() !== asOf || asOf > new Date().toISOString()) throw Error("Invalid issuer cutoff");
  const days = quarter.map(({ fund, ex, pay, optional }) => [fund, ex, pay, optional]);
  const { stdout } = await promisify(execFile)("python3", ["-B", join(root, "scripts", "archive-control-issuers.py"),
    through, close, asOf, JSON.stringify(days)], { cwd: root, timeout: 60_000, maxBuffer: 16_000 });
  const cash: MarketParquetIssuerCash = JSON.parse(stdout);
  if (Object.keys(cash).length !== ETF_SYMBOLS.length || ETF_SYMBOLS.some(fund => {
    const rows = cash[fund];
    return !Array.isArray(rows) || !rows.length || rows.some(({ session, amount }, i) =>
      !exchangeSession(session) || session > through || session < "2026-01-01" ||
      (i > 0 && rows[i - 1].session >= session) || !Number.isFinite(amount) || amount <= 0);
  })) throw Error("Invalid historical issuer totals");
  return cash;
}

function failure(error: unknown): State {
  if (error instanceof ComparisonUnavailable && error.message.startsWith("Missing saved ") ||
      error instanceof Error && error.message.startsWith("Missing verified corporate-action original for ")) return "missing";
  if (error instanceof ComparisonUnavailable && error.message.includes(" catalogue has not delivered ") ||
      error instanceof Error && error.message === "ETF price catalogue has not verified the requested close") return "catalogue";
  return "review";
}

/** Replay all registered targets locally. Capture only absent references. The
 * original licensed daily collector still owns settlement and its own checks. */
export async function prepareArchiveControls(root: string, queue: Pick<PrivatePriceQueue, "asOf" | "registeredAt" | "jobs">,
  capture = false, reader: Reader = collectMarketHistoryFundReference, issuers = savedArchiveCash,
  visit: { signal?: AbortSignal; request?:typeof fetch } = {}): Promise<ReferenceReadiness> {
  const { asOf, registeredAt } = queue;
  if (new Date(asOf).toISOString() !== asOf || asOf > new Date().toISOString()) throw Error("Invalid comparison time");
  const through = latestReviewedIssuerClose(asOf);
  const jobs = queue.jobs.map(row => ({ symbol: row.symbol, day: row.day, editions: row.editions, state: "issuer" as State }));
  const unique = new Set<string>();
  for (const job of jobs) {
    const s = exchangeSession(job.day);
    const id = job.day + "/" + job.symbol;
    if (!s || !registeredAt || new Date(registeredAt).toISOString() !== registeredAt || registeredAt >= s.openAt ||
        s.closeAt >= asOf || Date.parse(s.closeAt) - Date.parse(s.openAt) !== 23_400_000 ||
        !ETF_SYMBOLS.includes(job.symbol) || !Number.isSafeInteger(job.editions) || job.editions < 1 || unique.has(id))
      throw Error("Invalid registered daily comparison");
    if (!through || job.day > through) job.state = "calendar";
    unique.add(id);
  }
  jobs.sort((a, b) => b.day.localeCompare(a.day) || ETF_SYMBOLS.indexOf(a.symbol) - ETF_SYMBOLS.indexOf(b.symbol));
  const report = () => {
    const ready = jobs.filter(job => job.state === "verified");
    return { through, jobs, verified: ready.length, coveredTargets: ready.reduce((n, job) => n + job.editions, 0) };
  };
  const eligible=jobs.filter(job=>job.state!=="calendar");
  if (!through || !eligible.length) return report();
  const cash = await issuers(root, through, asOf).catch(() => null);
  if (!cash) return report();
  const signal = visit.signal ?? AbortSignal.timeout(120_000);
  const offline: typeof fetch = async () => { throw Error("No network in reference replay"); };
  const fetcher: typeof fetch = async (input, init) => {
    return (visit.request ?? fetch)(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal });
  };
  const catalogue = new StockCatalogueVisit(fetcher);
  async function check(job: Job, cutoff?: string): Promise<State> {
    try {
      const { proof, prices } = await reader(root, job.symbol, [job.day], cash![job.symbol], !!cutoff,
        { ...(cutoff ? { asOf: cutoff } : { catalogue }), signal, fetcher: cutoff ? offline : fetcher });
      if (proof.symbol !== job.symbol || prices.length !== 1 || prices[0].session !== job.day) return "review";
      return "verified";
    } catch (error) { return failure(error); }
  }
  for (const job of eligible) job.state = await check(job, asOf);
  if (!capture) return report();
  // At most two eligible free requests per fund (one request set per
  // fund-day). An unpublished catalogue date costs no credits.
  const attempts = new Map<string, number>();
  for (const job of jobs) {
    if (job.state !== "missing") continue;
    const count = attempts.get(job.symbol) ?? 0;
    if (signal.aborted || count >= 2) { job.state = "deferred"; continue; }
    job.state = await check(job);
    if (job.state !== "catalogue") attempts.set(job.symbol, count + 1);
    // Report success only after an independent, network-free read from disk.
    if (job.state === "verified") job.state = await check(job, new Date().toISOString());
  }
  return report();
}
