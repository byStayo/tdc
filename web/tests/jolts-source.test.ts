import { strict as assert } from "node:assert";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { effectiveStatus } from "../lib/consensus/engine.ts";
import { validateJolts } from "../lib/consensus/jolts-signal.ts";
import { collectJolts, loadJolts, nextJoltsTime, verifyJoltsOriginals } from "../lib/consensus/jolts-source.ts";
import { joltsIndex } from "../lib/consensus/jolts-originals.ts";

const now = "2026-12-13T19:33:00.000Z", expiry = "2027-01-05T15:00:00.000Z";
const catalog = '<li><a href="/news.release/archives/jolts_11032026.htm">September 2026</a></li>' +
  '<li><a href="/news.release/archives/jolts_12012026.htm">October 2026</a></li>';
const upcoming = "The Job Openings and Labor Turnover news release for November 2026 is scheduled to be " +
 "published on Tuesday, January 5, 2027, at 10:00 a.m. (ET).";
function release(current: boolean) {
  const dates = current ? "Oct. 2025 Sept. 2026 Oct. 2026 (p)" : "Sept. 2025 Aug. 2026 Sept. 2026 (p)";
  const prefix = "For release 10:00 a.m. (ET) Tuesday, " +
    (current ? "December 1, 2026 Job Openings and Labor Turnover - October 2026 " :
      "November 3, 2026 Job Openings and Labor Turnover - September 2026 ");
  const notice = current ? upcoming : upcoming.replace("November", "October").replace("January 5, 2027", "December 1, 2026");
  const table = (name: string, values: string) => " Table " + name + " levels and rates by industry and region, " +
    "seasonally adjusted (1) Industry and region Levels (in thousands) Rates (2) " + dates + " " + dates +
    " Total " + values + " 3.3 3.4 3.5 INDUSTRY Total private";
  return prefix + notice + table("1. Job openings", current ? "7,000 7,010 7,020" : "6,800 6,920 7,000") +
    table("2. Hires", current ? "4,900 5,080 5,000" : "4,700 4,710 5,020");
}
const fake = (alter: (s: string) => string = s => s) => async (url: string) => new Response(
  url === joltsIndex ? catalog : url.endsWith("_11032026.htm") ? release(false) : alter(release(true)),
  { headers: { "content-type": "text/html" } },
);
test("source checks lock release months, next ET time, calendar rollover and publication clocks", () => {
  assert.equal(nextJoltsTime(upcoming, "2026-10"), expiry);
  assert.throws(() => nextJoltsTime(upcoming, "2026-09"));
  assert.throws(() => nextJoltsTime(upcoming.replace("Tuesday", "Monday"), "2026-10"));
  assert.throws(() => nextJoltsTime(upcoming + " " + upcoming, "2026-10"));
  assert.throws(() => nextJoltsTime(upcoming.replace("10:00", "11:00"), "2026-10"));
});
test("current paired JOLTS packet expires, resists changed values, carries no vote and never rewrites an archive", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
  const root = await mkdtemp(join(tmpdir(), "jolts-check-"));
  try {
    assert.equal(await loadJolts(root, now), null);
    const first = await collectJolts(root, fake());
    assert.equal(first.source.observedAt, "2026-10-31");
    assert.equal(first.source.releasedAt, "2026-12-01T15:00:00.000Z");
    assert.deepEqual(first.metrics.map(m => m.value), [5000000, 7020000, -80000, 10000, 60000, 10000, 3.5, 3.5]);
    assert.deepEqual(first.instruments, ["MARKET", "SPY", "QQQ", "IWM", "DIA", "TLT"]);
    assert.deepEqual(first.directionalInstruments, []);
    assert.equal(effectiveStatus(first, "2027-01-05T14:59:59.999Z"), "available");
    assert.equal(effectiveStatus(first, expiry), "stale");
    assert.equal(await loadJolts(root, expiry), null);
    await assert.rejects(loadJolts(root, "2026-12-01T14:59:59.999Z"));
    assert.throws(() => validateJolts([first, first], now));
    assert.throws(() => validateJolts([{ ...first, scores: { ...first.scores, daily: 1 } }], now));
    assert.throws(() => validateJolts([{ ...first, summary: "Altered" }], now));
    assert.throws(() => validateJolts([first], expiry));
    await verifyJoltsOriginals(root, [first], now);
    assert.deepEqual(await collectJolts(root, fake(s => "<nav>New</nav>" + s)), first);
    await assert.rejects(collectJolts(root, async () => new Response("", { status: 503 })));
    assert.deepEqual(await loadJolts(root, now), first);
    await assert.rejects(collectJolts(root, fake(s => s.replace("5,080", "5,085"))), /revised/);
    assert.equal(await loadJolts(root, now), null);
    await assert.rejects(verifyJoltsOriginals(root, [first], now));
    assert.deepEqual(await collectJolts(root, fake()), first);
    const packet = join(root, ".consensus/private-jolts-live/v1", first.source.sha256 + ".json");
    assert.equal((await stat(packet)).mode & 0o077, 0);
    await writeFile(packet, "{}");
    await assert.rejects(verifyJoltsOriginals(root, [first], now));
  } finally { await rm(root, { recursive: true, force: true }); }
});
