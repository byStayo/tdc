import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { availableExchangeSessions, exchangeSession } from "./exchange-calendar.ts";
import { ETF_SYMBOLS } from "./marketparquet.ts";
import { calendarReadAt, calendarExpiresAt, quarter } from "./distribution-schedule.ts";
export { calendarReadAt, issuerSchedules } from "./distribution-schedule.ts";

// A review survives the payment period for the last ex-date. It says
// nothing about later trades, even if the current session is already over.
const firstClose="2026-12-11", lastClose="2026-12-31";
export function latestReviewedIssuerClose(asOf:string){
  if(new Date(asOf).toISOString()!==asOf)throw Error("Invalid issuer review time");
  if(asOf<calendarReadAt || asOf>=calendarExpiresAt)return null;
  return availableExchangeSessions(firstClose,lastClose)
    .filter(d=>exchangeSession(d)!.closeAt<asOf).at(-1)??null;
}

type Fund = typeof ETF_SYMBOLS[number];
type Payout = { ex: string; pay: string };
type Report = { fund: Fund; dates: Payout[] };
export function startDistributionReview(asOf: string) {
  if (asOf < calendarReadAt || asOf >= calendarExpiresAt) return null;
  return quarter.map(item => ({ ...item, overdue: 0, open: 0 }));
}

export type Exposure = ReturnType<typeof startDistributionReview>;
export function pendingDistribution(rows: Exposure, fund: Fund, sessions: readonly string[], elapsed: boolean) {
  // The return starts at the open. Buying on the ex-date earns no distribution.
  if (!rows || sessions.length < 2) return;
  for (const r of rows) {
    if (r.fund === fund && sessions.indexOf(r.ex) > 0) {
      if (elapsed) r.overdue++;
      else r.open++;
    }
  }
}

export function verifyIssuerDates(rows: NonNullable<Exposure>, through: string, reports: Report[]) {
  if (!exchangeSession(through) || through < firstClose || through > lastClose ||
      reports.length !== ETF_SYMBOLS.length || ETF_SYMBOLS.some(s => reports.filter(r => r.fund === s).length !== 1))
    throw Error("Missing issuer or invalid distribution date");
  const actual = new Map<string, string>();
  for (const { fund, dates } of reports) {
    if (!dates.length) throw Error("Empty distribution history");
    for (const { ex, pay } of dates) {
      const key = fund + "/" + ex;
      if (ex < "2026-01-01" || ex > through || pay < ex || !exchangeSession(ex) ||
          !exchangeSession(pay) || actual.has(key)) throw Error("Invalid issuer dates");
      actual.set(key, pay);
      if (ex >= "2026-10-01" && !rows.some(r => r.fund === fund && r.ex === ex && r.pay === pay))
        throw Error("Quarterly issuer dates changed");
    }
  }
  const events = rows.map(r => {
    const posted = actual.get(r.fund + "/" + r.ex) === r.pay;
    if (r.ex <= through && !r.optional && !posted) throw Error("Review a missing issuer payment");
    return { ...r, posted };
  }).filter(r => r.posted || !r.optional || r.ex > through);
  return { through, histories: reports.length, verified: actual.size, events };
}

async function readIssuerDates(root: string, asOf: string, rows: Exposure, collect: boolean) {
  if (!rows) return null;
  const through = latestReviewedIssuerClose(asOf);
  if (!through) throw Error("No completed session for distribution review");
  // Only foreground preparation under the publisher lock can collect. The
  // private board and historical comparisons always read local receipts.
  const flags = collect ? ["--capture-missing", JSON.stringify(quarter.map(e => [e.fund,e.ex,e.pay,e.optional]))] : [];
  const { stdout } = await promisify(execFile)("python3", ["-B", join(root, "scripts", "verify-issuer-distributions.py"),
    through, exchangeSession(through)!.closeAt, asOf, ...flags],
    { cwd: root, timeout: collect ? 120_000 : 60_000, maxBuffer: 16_000 });
  const data = JSON.parse(stdout);
  if (data.through !== through) throw Error("Issuer date mismatch");
  return verifyIssuerDates(rows, through, data.reports);
}

export function latestIssuerDates(root: string, asOf: string, rows: Exposure) {
  return readIssuerDates(root, asOf, rows, false);
}

export type IssuerCheck = Awaited<ReturnType<typeof latestIssuerDates>> | "review";

export function issuerSummary(check: IssuerCheck) {
  if (!check) return { status: "outside_review" as const };
  if (check === "review") return { status: "review" as const };
  const { through, verified, histories } = check;
  return { status: "verified" as const, through, histories, distributions: verified };
}

export async function reviewIssuerDates(root: string, collect = false) {
  const at = new Date().toISOString();
  return issuerSummary(await readIssuerDates(root, at, startDistributionReview(at), collect));
}
