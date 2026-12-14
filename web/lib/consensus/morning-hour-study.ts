import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { FIRST_RATE_SOURCE } from "./firstrate.ts";
import { KIBOT_SUBSCRIBER_EOD_SOURCE } from "./kibot-eod-disclosure.ts";
import { MARKET_HISTORY_SOURCE } from "./market-history-settlement.ts";
import { MARKETPARQUET_SOURCE } from "./marketparquet.ts";
import { hourId, morningHourPoints, verifyHourIssue } from "./morning-hour-input.ts";
import { MORNING_HOUR_POLICY as policy, MORNING_HOUR_SHA } from "./morning-hour-policy.ts";
import { createSecondaryStudy } from "./secondary-study.ts";

// The existing previous-day premarket hypothesis and daily rule registry
// remain frozen. Nothing from this study can qualify either one.
export async function verifyMorningHourMethod() {
  const bytes = await Promise.all(policy.modules.map(async name =>
    [name, createHash("sha256").update(await readFile(new URL(name + ".ts", import.meta.url))).digest("hex")]));
  const actual = createHash("sha256").update(JSON.stringify(bytes)).digest("hex");
  if (actual !== policy.implementationSha256) throw Error("Unregistered change to the morning test");
}

export const morningHourStudy = createSecondaryStudy({
  directory: ".consensus/private-morning-hour-study/v1", earliest: "2026-12-14T09:20:00.000Z",
  policy, policySha: MORNING_HOUR_SHA,
  requireNewRelease: true, disjointTests: true, protectThroughSettlement: true,
  verifyIssue: verifyHourIssue, verifyMethod: verifyMorningHourMethod,
  readPoints: morningHourPoints,
  validFeature: e => e.id === hourId(e.fund, e.session) && Math.abs(e.control) < 100 && Number(e.control.toFixed(1)) === e.control &&
    Number.isSafeInteger(e.candidate) && Math.abs(e.candidate) < 10000,
  granted: (fund, source) => source === MARKETPARQUET_SOURCE || source === KIBOT_SUBSCRIBER_EOD_SOURCE ||
    (fund === "TLT" ? source === MARKET_HISTORY_SOURCE : source === FIRST_RATE_SOURCE)
});
