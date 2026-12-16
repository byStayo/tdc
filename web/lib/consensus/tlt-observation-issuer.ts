import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { officialCashLocation, type CashDistribution } from "./corporate-adjustment.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { FIRST_RATE_LOCAL_REPLAY_MS } from "./firstrate-technicals.ts";
import { readTltIssuer } from "./market-history-settlement.ts";
import { calendarReadAt, startDistributionReview } from "./private-distributions.ts";
import { rangeInstant } from "./regular-session-range.ts";

const scripts = fileURLToPath(new URL("../../scripts/", import.meta.url));
const read = [
  "from importlib import import_module",
  "import json,sys",
  "verify = import_module('verify-issuer-distributions')",
  "print(json.dumps(verify.tlt_observation(*sys.argv[1:5],json.loads(sys.argv[5]))))",
].join("\n");

type Direct = {
  capturedAt: string; sha256: string; cash: CashDistribution[];
  url: string; responseUrl: string;
};

// The side capture exists only if the regular price bundle lacked this
// original. Replay it first even after the bundle arrives. Never fall through
// to a different receipt after a malformed, conflicting or late delivery.
// The settlement reader deliberately does not accept this location.
export async function readTltObservationIssuer(root: string, day: string, asOf: string) {
  const clock = exchangeSession(day);
  if (!clock || !rangeInstant(asOf)) throw Error("Invalid closing observation");
  const folder = join(root, ".consensus/private-issuer-dates", day, "TLT");
  try {
    if (!(await lstat(folder)).isDirectory()) throw Error("Unexpected issuer capture");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return readTltIssuer(root, {kind: "firstrate", session: day}, asOf);
  }
  const events = startDistributionReview(calendarReadAt)!.filter(r => r.fund === "TLT");
  if (day < calendarReadAt.slice(0, 10) || day > "2026-12-31" || asOf <= clock.closeAt)
    throw Error("TLT day outside independent issuer review");
  const calendar = events.map(r => [r.fund, r.ex, r.pay, r.optional]);
  const {stdout} = await promisify(execFile)("python3", ["-B", "-c", read, root, day, clock.closeAt, asOf,
    JSON.stringify(calendar)], {cwd: scripts, encoding: "utf8", timeout: FIRST_RATE_LOCAL_REPLAY_MS, maxBuffer: 16_000});
  const data = JSON.parse(stdout) as Direct;
  if (!officialCashLocation("TLT", data.url, data.responseUrl) || !rangeInstant(data.capturedAt) ||
      data.capturedAt <= clock.closeAt || data.capturedAt > asOf || !/^[0-9a-f]{64}$/.test(data.sha256) ||
      !data.cash.length || data.cash.some((c, i) => !exchangeSession(c.session) || c.session > day ||
        !Number.isFinite(c.amount) || c.amount <= 0 || (i > 0 && c.session <= data.cash[i - 1].session)))
    throw Error("Invalid TLT distribution evidence");
  return {...data, location: {kind: "issuer" as const, session: day}};
}
