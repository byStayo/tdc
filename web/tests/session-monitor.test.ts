import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { collectSessionMonitor, stageSessionMonitor } from "../lib/consensus/session-monitor.ts";

const session = "2026-11-27", expiresAt = "2026-11-30T14:30:00.000Z";
const checkedAt = "2026-11-30T13:00:00.000Z";
async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(checkedAt) });
  const root = await mkdtemp(join(tmpdir(), "tdc-monitor-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const rows = RANGE_FUNDS.map(fund => ({
    fund, session, observedAt: "2026-11-27T18:00:00.000Z", retrievedAt: checkedAt,
    direction: 0 as const, receiptSha256: "private", open: 180.01,
  }));
  const morning = RANGE_FUNDS.map(fund => ({
    fund, session, expiresAt, status: "observed" as const, changePct: -0.2,
    activeMinutes: 320, firstMinute: "private", lastMinute: "private",
    retrievedAt: checkedAt, sha256: "private",
  }));
  const providers = { regular: async () => ({session, rows}), premarket: async () => morning };
  return { root, path: join(root, "lib/consensus/monitor-current.json"), rows, morning, providers };
}

test("review stages only dated direction and premarket aggregates after an early close", async t => {
  const { root, path, providers } = await setup(t);
  const monitor = await collectSessionMonitor(root, providers);
  await assert.rejects(readFile(path), { code: "ENOENT" });
  assert.deepEqual(monitor, { checkedAt, funds: RANGE_FUNDS.map(fund => ({
    fund, regular: {session, direction: 0}, premarket: {session, changePct: -0.2, expiresAt},
  })) });
  assert.deepEqual(await stageSessionMonitor(root, providers), {monitor, staged: true});
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), monitor);
});

test("failure of either source keeps the other result and the last complete file", async t => {
  const { root, path, providers } = await setup(t);
  await stageSessionMonitor(root, providers);
  const original = await readFile(path, "utf8");
  const fail = async () => { throw Error("private"); };
  for (const key of ["regular", "premarket"] as const) {
    const { monitor, staged } = await stageSessionMonitor(root, { ...providers, [key]: fail });
    assert.equal(staged, false);
    assert.equal(JSON.stringify(monitor).includes("private"), false);
    assert.ok(monitor.funds.every(row => row[key] === null && row[key === "regular" ? "premarket" : "regular"]));
    assert.equal(await readFile(path, "utf8"), original);
  }
});

test("reject stale, duplicated, future and expired evidence independently", async t => {
  const { root, path, providers, rows, morning } = await setup(t);
  morning[0].session = "2026-11-25";
  rows.push(rows[1]);
  morning[2].retrievedAt = expiresAt;
  rows[3].observedAt = "2026-11-27T21:00:00.000Z";
  const { monitor, staged } = await stageSessionMonitor(root, providers);
  assert.equal(staged, false);
  assert.deepEqual(monitor.funds.map(row => [!!row.regular, !!row.premarket]),
    [[true,false], [false,true], [true,false], [false,true], [true,true]]);
  await assert.rejects(readFile(path), { code: "ENOENT" });
  t.mock.timers.setTime(Date.parse(expiresAt));
  const expired = await collectSessionMonitor(root, providers);
  assert.ok(expired.funds.every(row => !row.premarket));
});
