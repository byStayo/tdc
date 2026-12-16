import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { digest } from "../lib/consensus/history.ts";
import { renderPriceQueue } from "../lib/consensus/private-study-board.ts";
import { planPrivatePrices, pendingDailyComparisons, readPrivatePriceQueue } from "../lib/consensus/private-price-queue.ts";
import { ETF_SYMBOLS } from "../lib/consensus/marketparquet.ts";
import type { PrimaryPolicy } from "../lib/consensus/kibot-eod-primary.ts";
import { HORIZONS, type HistoryEntry } from "../lib/consensus/types.ts";

const registered = "2026-11-24T07:50:21.524Z", asOf = "2026-12-14T11:00:00.000Z", engineVersion = "consensus-rules-2.0.0";
const issued = (t: string) => ({ id: t.replace(/[:.]/g, "-"), issuedAt: t, engineVersion, sha256: "a".repeat(64) });
const history = ["2026-11-23T08:00", "2026-11-23T23:59", "2026-11-24T13:30", "2026-11-24T16:30",
  "2026-11-27T11:30", "2026-12-14T01:00"].map(t => issued(t + ":00.000Z"));
function targets(records: HistoryEntry[]) {
  return records.flatMap(s => ETF_SYMBOLS.flatMap(instrument => HORIZONS.map(horizon => ({
    snapshotId: s.id, instrument, horizon, reason: "Pending",
  }))));
}
const performance = { generatedAt: asOf, engineVersion, pending: targets(history) };
test("overlapping editions count once per target and create one job per eligible fund date", () => {
  const p = planPrivatePrices(history, [], performance, asOf, registered, null);
  assert.equal(p.targets, 90); assert.equal(p.due, 50); assert.equal(p.future, 40);
  assert.deepEqual(p.counts, { prior: 5, archive: 15, subscriber: 0, longer: 0, short: 30 });
  assert.equal(p.jobs.length, 10);
  assert.deepEqual(p.jobs.filter(x => x.symbol === "TLT"), [
    { day: "2026-11-25", symbol: "TLT", editions: 1 }, { day: "2026-11-24", symbol: "TLT", editions: 2 }]);
  const calendar = ["2026-12-11", "2026-11-27", "2026-11-25", "2026-11-24", "2026-11-23"];
  assert.deepEqual(pendingDailyComparisons(calendar, p, "SPY"), ["2026-11-25", "2026-11-24"]);
  assert.deepEqual(pendingDailyComparisons(calendar.slice(0, 2), p, "TLT"), []);
  assert.doesNotMatch(JSON.stringify(p), /Pending|openAt|sha256|credential|returnPct|priceDigest/);
});

test("the dashboard counts the closing instant exactly as the outcome audit does", () => {
  for (const [date, time] of [["2026-11-25", "21:00"], ["2026-11-27", "18:00"]]) {
    const h = [issued(date + "T08:00:00.000Z")];
    const p = { ...performance, generatedAt: h[0].issuedAt, pending: targets(h) };
    const close = date + "T" + time + ":00.000Z";
    const before = new Date(Date.parse(close) - 1).toISOString();
    assert.equal(planPrivatePrices(h, [], p, before, registered, null).due, 0);
    const at = planPrivatePrices(h, [], p, close, registered, null);
    assert.equal(at.due, 0);
    assert.equal(at.atBell, 5);
    assert.equal(at.jobs.length, 0);
    assert.match(renderPriceQueue(at), /5 overdue.*10 awaiting their close/);
    assert.match(renderPriceQueue(at), /5 reached the bell/);
  }
});

test("a preselected subscriber excludes the date through a later resumption of the default source", () => {
  const choice = { registeredAt: "2026-11-24T14:29:59.999Z", changes: [{ recordedAt: "2026-11-25T12:00:00.000Z", action: "resume-default" }] } as unknown as PrimaryPolicy;
  const p = planPrivatePrices(history, [], performance, asOf, registered, choice);
  assert.equal(p.counts.subscriber, 10);
  assert.equal(p.counts.archive, 5);
  assert.deepEqual(pendingDailyComparisons(["2026-11-25", "2026-11-24"], p, "TLT"), ["2026-11-25"]);
  assert.equal(planPrivatePrices(history, [], performance, asOf, "2026-11-24T14:30:00.000Z", null).counts.archive, 5);
  assert.equal(planPrivatePrices(history, [], performance, asOf, null, null).counts.archive, 0);
});

test("never resurrect a resolved date, conflate horizons or release eligibility at the closing instant", () => {
  const row = issued("2026-11-24T14:00:00.000Z"), pending = targets([row]);
  const at = "2026-11-24T21:00:00.000Z", report = { ...performance, pending, generatedAt: "2026-11-24T14:01:00.000Z" };
  const plan = (now: string) => planPrivatePrices([row], [], report, now, registered, null);
  assert.equal(plan(at).due, 0);
  assert.equal(plan("2026-11-24T21:00:00.001Z").due, 5);
  const rest = pending.filter(x => x.horizon !== "daily" || x.instrument === "TLT");
  const resolved = pending.filter(x => !rest.includes(x)).map(({ reason, ...identity }) => ({ ...identity, engineVersion }));
  const p = planPrivatePrices([row], resolved, { ...report, pending: rest }, asOf, registered, null);
  assert.deepEqual(p.jobs, [{ day: "2026-11-24", symbol: "TLT", editions: 1 }]);
  assert.equal(pendingDailyComparisons(["2026-11-24"], p, "SPY").length, 0);
  assert.throws(() => planPrivatePrices([row], resolved, report, asOf, registered, null), /duplicate/);
  assert.throws(() => planPrivatePrices([row], [], { ...report, pending: rest }, asOf, registered, null), /Incomplete/);
});

test("a full week outside a short session has no daily archive eligibility", () => {
  const h = [issued("2026-11-30T13:00:00.000Z")];
  const p = planPrivatePrices(h, [], { ...performance, pending: targets(h) }, asOf, registered, null);
  assert.equal(p.counts.longer, 5); assert.equal(p.counts.short, 0); assert.equal(p.counts.archive, 5);
  assert.equal(p.future, 5);
});

test("the owner queue reads only completed, paired identities, rechecking dates and hashes", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-price-plan-")); t.after(() => rm(root, { recursive: true, force: true }));
  const save = async (file: string, x: unknown) => writeFile(join(root, file), JSON.stringify(x));
  const state = "lib/consensus/evaluation-state.json", index = "public/consensus/index.json", outcomes = "public/consensus/outcomes.json",
    report = "lib/consensus/performance.json";
  const receipt = { schemaVersion: 1, status: "complete", hashes: { [outcomes]: digest([]), [report]: digest(performance) } };
  for (const folder of ["lib/consensus", "public/consensus"]) await mkdir(join(root, folder), { recursive: true });
  await save(state, receipt); await save(index, history); await save(outcomes, []); await save(report, performance);
  const run = () => readPrivatePriceQueue(root, asOf, registered, history.at(-1)!.id);
  assert.equal((await run()).jobs.length, 10);
  await save(index, history.slice(1)); await assert.rejects(run(), /Unknown/);
  await save(index, [...history].reverse()); await assert.rejects(run());
  await save(index, history); await save(report, { ...performance, pending: [] }); await assert.rejects(run(), /inventory/);
  await save(report, performance); await save(state, { ...receipt, status: "pending" }); await assert.rejects(run(), /inventory/);
  assert.equal(JSON.parse(await readFile(join(root, state), "utf8")).status, "pending");
});

test("the private board keeps comparison dates distinct from forecast counts and excludes prices", () => {
  const p = planPrivatePrices(history, [], performance, asOf, registered, null);
  const rendered = renderPriceQueue(p);
  assert.match(rendered, /50 overdue/);
  assert.match(rendered, /40 awaiting their close/);
  assert.match(rendered, /10 daily comparisons for 15 overdue forecasts/);
  assert.match(rendered, /TLT<\/th><td>2026-11-24<\/td><td>2<\/td>/);
  assert.doesNotMatch(rendered, /Pending|sha256|returnPct|\.json|credential|openAt|priceDigest/i);
  const controls = renderPriceQueue({ ...p, controls: {
    through: "2026-12-14", jobs: p.jobs.map(j => ({ ...j, state: j === p.jobs[0] ? "verified" : "missing" })),
    verified: 1, coveredTargets: p.jobs[0].editions,
  } });
  assert.match(controls, /Independent checks · 1 of 10/);
  assert.match(controls, /of 15\s+overdue forecasts have a verified reference/);
  assert.equal(controls.match(/<td>Verified<\/td>/g)?.length, 1);
  assert.equal(controls.match(/<td>No receipt<\/td>/g)?.length, 9);
  assert.equal(renderPriceQueue(null), "");
  assert.match(renderPriceQueue("review"), /Recheck the edition/);
  const p2 = planPrivatePrices(history, [], performance, asOf, null, null);
  assert.doesNotMatch(renderPriceQueue(p2), /<table|Daily archive|newest first/);
});
