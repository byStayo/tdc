import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { FIRST_RATE_SOURCE } from "./firstrate.ts";
import { KIBOT_SUBSCRIBER_EOD_SOURCE } from "./kibot-eod-disclosure.ts";
import { MARKETPARQUET_SOURCE } from "./marketparquet.ts";
import { createSecondaryStudy } from "./secondary-study.ts";
import { revisionId, revisionPoints, verifyRevisionIssue } from "./target-revision-input.ts";
import { TARGET_REVISION_POLICY as policy, TARGET_REVISION_SHA } from "./target-revision-policy.ts";

export async function verifyRevisionMethod() {
  const parts = await Promise.all(policy.modules.map(async name =>
    [name, createHash("sha256").update(await readFile(new URL(name, import.meta.url))).digest("hex")]));
  if (createHash("sha256").update(JSON.stringify(parts)).digest("hex") !== policy.implementationSha256)
    throw Error("Target revision study no longer matches the preregistered method");
}

const levels = new Set([3, 4, 5].flatMap(n => Array.from({ length: 2 * n + 1 }, (_, i) => Math.round(100 * (i - n) / n))));
export const revisionStudy = createSecondaryStudy({
  directory: ".consensus/private-target-revision-study/v1", earliest: "2026-12-14T10:45:00.000Z",
  policy, policySha: TARGET_REVISION_SHA,
  requireNewRelease: true, disjointTests: true, protectThroughSettlement: true,
  verifyMethod: verifyRevisionMethod, verifyIssue: verifyRevisionIssue,
  readPoints: revisionPoints,
  validFeature: e => e.fund !== "TLT" && e.id === revisionId(e.fund, e.session) &&
    Number.isSafeInteger(e.control) && Math.abs(e.control) <= 200 && levels.has(e.candidate),
  granted: (fund, source) => fund !== "TLT" &&
    (source === FIRST_RATE_SOURCE || source === MARKETPARQUET_SOURCE || source === KIBOT_SUBSCRIBER_EOD_SOURCE)
});
