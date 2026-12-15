import { privateProviderUsage, renderProviderUsage } from "../lib/consensus/private-provider-usage.ts";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  usageGroup, readSentiSenseUsage, measuredSentiSense, estimateSentiSenseMonth,
  reserveOpeningCalls, socialRequestPlan, scheduledSocialPlan
} from "../lib/consensus/sentisense-usage.ts";

const date = "2026-12-14T12:40:00.000Z";
const url = "https://app.sentisense.ai/api/";
const actual = (route: string) => new URL(url + route);
const sample = async (t: TestContext) => {
  const root = await mkdtemp(join(tmpdir(), "tdc-usage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, path: join(root, ".consensus/private-sentisense/usage/2026-12.jsonl") };
};
const provider = (n: number, status = 200) => async () => Response.json({ secret: "response-only" },
  { status, headers: { "x-ratelimit-limit": String(n), "x-ratelimit-remaining": "0", "x-private": "secret-data" } });

test("classify monthly and discovery endpoints without retaining a URL, account, query or payload", async t => {
  const { root, path } = await sample(t);
  const tracker = measuredSentiSense(root, provider(30), () => date);
  const routes = {
    discovery: ["v1/etfs", "v1/stocks/with-kpis", "v1/stocks/AAPL/kpis/types", "v1/institutional/institutions", "v1/calendar"],
    issuer: ["v1/analyst/AAPL/estimates", "v1/stocks", "v1/analyst/MSFT/consensus/history?limit=30"],
    ratings: ["v1/etfs/QQQ/aggregates/analyst"], options: ["v1/stocks/SPY/options/history"],
    news: ["v1/documents/ticker/DIA/range?source=NEWS"], x: ["v1/documents/ticker/TLT/range?source=X"],
    morning: ["v1/stocks/chart?ticker=IWM"], social: ["v2/metrics/entity/SPY/metric/mentions"],
    continuity: ["v2/metrics/entity/SPY/metric/sentiment/mean-by/source"], other: ["v1/unidentified"],
  };
  const requests = Object.entries(routes).flatMap(([group, paths]) => paths.map(p => {
    const u = actual(p);
    u.searchParams.set("test", "sensitive");
    assert.equal(usageGroup(u), group);
    return tracker.fetcher(u, { headers: { "X-SentiSense-API-Key": "fixture" } });
  }));
  for (const r of await Promise.all(requests)) assert.deepEqual(await r.json(), { secret: "response-only" });
  const s = await readSentiSenseUsage(root, date);
  assert.equal(s.attempts, requests.length);
  assert.equal(s.freeSuccesses, requests.length - 5);
  assert.equal(s.byGroup.x, 1);
  assert.equal(s.byGroup.other, 1);
  assert.equal(s.limits, 0);
  assert.equal(s.reserve?.coreReserve, 13 * 44 - 7);
  assert.equal(s.reserve?.laterSessions, 12);
  const saved = await readFile(path, "utf8");
  assert.equal((await stat(path)).mode & 0o077, 0);
  assert.doesNotMatch(saved, /http|v1|fixture|secret|sensitive|SPY|ETF|response-only|QCOM|X-Senti/i);
  await assert.rejects(tracker.fetcher("https://example.org/api/v1/stocks"));
  assert.equal((await readSentiSenseUsage(root, date)).attempts, requests.length);
});

test("the two transports share counts, while refusal and preview activity cannot consume the measured free pool", async t => {
  const { root } = await sample(t);
  const key = "ss_live_synthetic_key";
  const read = (n: number, status = 200) => measuredSentiSense(root, provider(n, status), () => date);
  const preview = await read(10).receive("stocks/chart", key);
  assert.equal(preview.perMinute, 10);
  assert.equal((await readSentiSenseUsage(root, date)).reserve, null);
  await assert.rejects(read(30, 429).receive("etfs", key));
  await read(30, 403).fetcher(actual("v2/metrics/entity/SPY/metric/mentions"));
  await read(30).fetcher(actual("v2/metrics/entity/TLT/metric/mentions"));
  await assert.rejects(measuredSentiSense(root, async () => { throw Error("offline"); }, () => date).receive("stocks", key));
  const report = await readSentiSenseUsage(root, date);
  assert.equal(report.attempts, 5);
  assert.equal(report.limits, 1);
  assert.equal(report.errors, 3);
  assert.equal(report.freeSuccesses, 1);
  assert.equal(report.byGroup.social, 2);
  assert.equal((await readSentiSenseUsage(root, "2026-12-16T05:00:00.000Z")).reserve, null);
  const newMonth = await readSentiSenseUsage(root, "2027-01-02T12:00:00.000Z");
  assert.equal(newMonth.attempts, 0);
  assert.equal(newMonth.since, null);
});

test("unverified records cannot present a quota decision", async t => {
  const { root, path } = await sample(t);
  await measuredSentiSense(root, provider(30), () => date).fetcher(actual("v1/stocks"));
  await chmod(path, 0o644);
  await assert.rejects(readSentiSenseUsage(root, date), /Private/);
  await chmod(path, 0o600);
  for (const text of ["[1", JSON.stringify([1, "made-up", "ok", 30]) + "\n",
    JSON.stringify([Date.parse(date) / 60000 + 1, "x", "ok", 30]) + "\n"]) {
    await writeFile(path, text);
    await assert.rejects(readSentiSenseUsage(root, date));
  }
});

test("monthly scenarios separate expected delivery from actual account activity", () => {
  assert.deepEqual(estimateSentiSenseMonth("2026-12"), {
    month: "2026-12", sessions: 22,
    additionalTradingDateChecks: 4, corePerDay: 44, coreRequests: 968, fullWithFiveX: 1688, fullWithTwentyX: 2018, freeLimit: 1000
  });
  assert.equal(estimateSentiSenseMonth("2027-01")?.sessions, 19);
  assert.equal(estimateSentiSenseMonth("2036-03"), null);
  assert.throws(() => estimateSentiSenseMonth("2026-13"));
  assert.equal(reserveOpeningCalls("2026-12-31T12:43:00.000Z", 963, 5)?.coreShortfall, 2);
  assert.equal(reserveOpeningCalls("2026-12-31T14:31:00.000Z", 982, 5)?.optionalToday, 18);
  assert.equal(reserveOpeningCalls("2027-01-01T01:00:00.000Z", 0, 0), null);
  assert.equal(reserveOpeningCalls("2026-12-25T12:48:00.000Z", 900, 0)?.optionalToday,0);
  assert.equal(reserveOpeningCalls("2026-12-25T12:48:00.000Z", 0, 0)?.coreReserve,4*44);
  assert.equal(reserveOpeningCalls("2026-12-25T12:48:00.000Z", 0, 0)?.optionalToday,0);
  assert.throws(() => reserveOpeningCalls(date, -3, 5));
  assert.throws(() => reserveOpeningCalls(date, 2, 57));
});

test("a stale provider header, an unreadable counter or a holiday cannot unlock a full social run",async t=>{
  const {root}=await sample(t);
  const at="2026-12-31T12:48:00.000Z";
  await measuredSentiSense(root,provider(30),()=>date).fetcher(actual("v1/stocks"));
  const report=await readSentiSenseUsage(root,at);
  assert.equal(report.reserve,null);
  const usage={...report,attempts:953,discovery:2};
  // A stale minute limit cannot prove paid access. Protect all 44 ordinary
  // calls even with no new options response. Allow one X request per ETF.
  const first=socialRequestPlan(5,false),none=socialRequestPlan(0,false);
  assert.deepEqual(scheduledSocialPlan(at,usage,false),first);
  assert.deepEqual(scheduledSocialPlan(at,{...usage,attempts:954},false),none);
  assert.deepEqual(scheduledSocialPlan(at,null,true),none);
  assert.deepEqual(scheduledSocialPlan("2026-12-25T12:48:00.000Z",
    {...report,currentDate:"2026-12-25"},true),none);
  assert.deepEqual(scheduledSocialPlan("2026-12-24T12:48:00.000Z",
    {...report,currentDate:"2026-12-24"},true),socialRequestPlan(65,true));
  assert.deepEqual(scheduledSocialPlan("2027-01-04T12:48:00.000Z",report,false),none);
  assert.deepEqual(scheduledSocialPlan(at,{...usage,reserve:reserveOpeningCalls(at,954,5)},false),
    socialRequestPlan(7,false));
});

test("fund screens have priority when capacity is tight and no partial survey or unbudgeted page is requested", () => {
  assert.deepEqual(socialRequestPlan(65, true), { daily: true, session: true, continuity: true, xRequests: 20 });
  assert.deepEqual(socialRequestPlan(50, false), { daily: true, session: false, continuity: true, xRequests: 20 });
  assert.deepEqual(socialRequestPlan(5, true), { daily: false, session: false, continuity: false, xRequests: 5 });
  for (let calls = 0; calls <= 1000; calls++) {
    const { optionalToday, coreReserve } = reserveOpeningCalls(date, calls, 5)!;
    for (const separate of [true, false]) {
      const { daily, session, continuity, xRequests } = socialRequestPlan(optionalToday, separate);
      assert(!session || separate && daily);
      assert(xRequests === 0 || xRequests >= 5 && xRequests <= 20);
      const total = 15 * Number(daily) + 15 * Number(session) + 10 * Number(continuity) + xRequests;
      assert(total <= optionalToday && total <= Math.max(0, 1000 - coreReserve - calls));
    }
  }
  assert.throws(() => socialRequestPlan(-1, true));
});

test("owner panel shows when access changes and never exposes source details", async t => {
  const { root, path } = await sample(t);
  const original = process.env.SENTISENSE_API_KEY;
  t.after(() => { if (original === undefined) delete process.env.SENTISENSE_API_KEY; else process.env.SENTISENSE_API_KEY = original; });
  delete process.env.SENTISENSE_API_KEY;
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(date) });
  const tracker = measuredSentiSense(root, provider(30), () => date);
  await tracker.fetcher(actual("v1/stocks/QQQ/options/history?protected=yes"));
  const file = join(root, ".consensus", "private-sentisense", "temporary-access.json");
  const key = "ss_live_synthetic_fixture";
  await writeFile(file, JSON.stringify({
    apiKey: key, expiresAt: Date.parse("2026-12-16T05:31:15.000Z") / 1000,
    keepUrl: "https://example.org/sensitive", payload: "<script>"
  }), { mode: 0o600 });
  const data = await privateProviderUsage(root, date);
  const html = renderProviderUsage(data);
  assert.equal(data.access.label, "Temporary access");
  assert.match(html, /Dec 16.*12:31/);
  assert.match(html, /1,688–2,018/);
  assert.match(html, /968/);
  assert.match(html, /571 calls/);
  assert.match(html, /<dt>Option histories<\/dt><dd>1/);
  assert.doesNotMatch(JSON.stringify(data) + html, /QQQ|protected|ss_live|https:|<script|sensitive|secret-data|response-only/);
  t.mock.timers.tick(3 * 86_400_000);
  assert.equal((await privateProviderUsage(root, new Date().toISOString())).access.label, "Preview expired");
  process.env.SENTISENSE_API_KEY = key;
  assert.deepEqual((await privateProviderUsage(root, new Date().toISOString())).access, { label: "Configured", expiry: null });
  await writeFile(path, "partial");
  const failure = renderProviderUsage(await privateProviderUsage(root, date));
  assert.match(failure, /totals are unavailable/);
  assert.doesNotMatch(failure, /partial|ss_live|1,688/);
});
