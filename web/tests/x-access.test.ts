import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, readFile, stat, chmod, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { checkXAccess, xAccessStatus, xCreditFile } from "../lib/consensus/x-access.ts";
import { socialStatus } from "../lib/consensus/private-social-status.ts";
import { xAccessOnly } from "../scripts/collect-following-feeds.ts";
import { acquirePublicationLock } from "../lib/publication-lock.ts";

const input = { bearerToken: "synthetic-test-input" };
const time = () => new Date().toISOString();
const data = (total = 0, paid = 0, free = 0) => ({ data: { total_balance: total, prepaid_balance: paid, free_balance: free, free_grants: [{ amount: 123.45 }], extra: "ignore" } });
const reply = (v: unknown, at = Date.now()) => Response.json(v, { headers: { date: new Date(at).toUTCString() } });
const setup = async (t: TestContext) => {
  const root = await mkdtemp(join(tmpdir(), "tdc-x-access-")); t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, ".editorial");
  await durableDirectory(dir, 0o700);
  const file = join(dir, xCreditFile), settings = join(dir, "following-config.json");
  await durableJSON(settings, { xPublic: input });
  return { root, dir, file, settings };
};

test("X usage checks distinguish accepted apps with zero credits from a delivered post sample", async t => {
  const { root, dir, file, settings } = await setup(t);
  let calls = 0;
  const report = await xAccessOnly(root, async (url, init) => {
    calls++; assert.equal(url, "https://api.x.com/2/usage/credits"); assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error"); assert.equal(init?.cache, "no-store");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + input.bearerToken);
    return reply(data());
  });
  assert.equal(calls, 1);
  assert.equal(report.state, "empty"); assert.equal(report.postReads, 0);
  const summary = await socialStatus(root, time());
  assert.equal(summary.x, "No current check"); assert.match(summary.xAccess!.label, /No usable credits/);
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(saved, { state: "empty", checkedAt: report.checkedAt, version: 1 });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.doesNotMatch(JSON.stringify(report), /synthetic|balance|grant|amount|ignore|123\.45/);
  assert.equal((await readdir(dir)).some(f => f.startsWith("following-x-attempt-") || f === "following-digest.json"), false);
  const at = (n: number) => new Date(Date.parse(report.checkedAt) + n).toISOString();
  assert.equal(await xAccessStatus(dir, at(-1)), null);
  assert.ok(await xAccessStatus(dir, at(86_399_999)));
  assert.equal(await xAccessStatus(dir, at(86_400_000)), null);
  await durableJSON(file, { ...saved, account: "private" });
  assert.equal(await xAccessStatus(dir, time()), null);
  await durableJSON(file, { ...saved, state: "__proto__" });
  assert.equal(await xAccessStatus(dir, time()), null);
  await durableJSON(file, saved);
  await chmod(file, 0o644);
  assert.equal(await xAccessStatus(dir, time()), null);
  await chmod(file, 0o600);
  await rename(settings, settings + ".old");
  assert.equal(await xAccessStatus(dir, time()), null);
});

test("no app, no read, no new digest and no second reader under an occupied lock", async t => {
  const { root, settings } = await setup(t);
  await durableJSON(settings, { instagram: {} });
  let calls = 0;
  const reader = async () => { calls++; return reply(data()) };
  const r = await xAccessOnly(root, reader);
  assert.equal(r.state, "unconfigured");
  await durableJSON(settings, { xPublic: input });
  const release = await acquirePublicationLock(root, "overlap", "following-digest.lock");
  try { await assert.rejects(xAccessOnly(root, reader), /busy/); } finally { await release(); }
  assert.equal(calls, 0);
});

test("validate the total, allow negative prepaid credit and withhold any ambiguous API response", async () => {
  for (const [response, state] of [
    [reply(data(0, -5, 4)), "empty"], [reply(data(1, -5, 6)), "positive"],
    [reply(data(2.25, 2.25)), "positive"], [reply(data(0, 1, 1)), "unavailable"],
    [reply(data(1, 2, -1)), "unavailable"], [reply({ data: { total_balance: "5" } }), "unavailable"],
    [reply({ ...data(), errors: [{ message: "private" }] }), "unavailable"],
    [reply(data(1, 1), Date.now() - 121_000), "unavailable"],
    [reply({ ...data(1, 1), large: "a".repeat(33_000) }), "unavailable"],
    [new Response("error", { status: 401 }), "unauthorized"], [new Response("error", { status: 429 }), "limited"],
    [new Response("error", { status: 403 }), "forbidden"], [new Response("error", { status: 502 }), "unavailable"],
    [new Response("error", { status: 402 }), "unavailable"],
  ] as const) assert.equal((await checkXAccess(input, async () => response)).state, state);
  const r = await checkXAccess(input, async () => { throw new Error("synthetic") });
  assert.equal(r.state, "unavailable"); assert.doesNotMatch(JSON.stringify(r), /synthetic/);
});
