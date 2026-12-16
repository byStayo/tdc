import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { positioning } from "../lib/consensus/collector.ts";
import { extractCftcChange, positioningURL, verifyCftcOriginal } from "../lib/consensus/cftc-originals.ts";

const at = "2026-11-06T22:45:00.000Z", later = "2026-11-07T12:00:00.000Z";
const directory = ".consensus/private-cftc-managers/v1";
const codes = ["13874A", "209742", "239742", "124603"];
function sample() {
  return codes.flatMap((code, i) => ["2026-10-27", "2026-11-03"].map((day, j) => {
    const released = (j ? "2026-11-06" : "2026-10-30") + `T20:30:0${i}.000Z`;
    return {
      id: day.replaceAll("-", "").slice(2) + code + "F",
      report_date_as_yyyy_mm_dd: day + "T00:00:00.000",
      cftc_contract_market_code: code, market_and_exchange_names: "Synthetic futures market",
      contract_units: "contracts", futonly_or_combined: "FutOnly",
      open_interest_all: j ? "200" : "100", asset_mgr_positions_long: String(j ? [50, 25, 40, 60][i] : 20),
      asset_mgr_positions_short: j ? "20" : "10", ":created_at": released, ":updated_at": released,
    };
  }));
}
async function capture(root?: string, rows = sample()) {
  const requests: string[] = [];
  const signals = await positioning(async url => {
    requests.push(url);
    return new Response(JSON.stringify(rows));
  }, root);
  assert.deepEqual(requests, [positioningURL()]);
  return { signals, cutoff: new Date().toISOString() };
}
async function isolated(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "daily-cftc-original-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}

test("authored CFTC captures reuse exact bodies and preserve all published fields, deliveries and report keys", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  await isolated(async root => {
    const unretained = await capture();
    assert.equal(await verifyCftcOriginal(root, unretained, "SPY"), false);
    assert.deepEqual(await readdir(root), []);
    const issued = await capture(root);
    assert.deepEqual(issued, unretained);
    const change = extractCftcChange(issued, "SPY");
    assert.deepEqual(change, {
      releaseKey: "cftc-managers:SPY:2026-11-03", from: "2026-10-27", through: "2026-11-03",
      receivedAt: at, releasedAt: "2026-11-06T20:30:00.000Z", sourceHash: issued.signals[0].source.sha256,
      value: 5, direction: 1,
    });
    assert.equal(extractCftcChange(issued, "QQQ")?.value, -7.5);
    assert.equal(extractCftcChange(issued, "IWM")?.direction, 0);
    assert.equal(extractCftcChange(issued, "MARKET")?.value, 1);
    assert.equal(extractCftcChange(issued, "MARKET")?.releasedAt, "2026-11-06T20:30:03.000Z");
    for (const fund of ["MARKET", "SPY", "QQQ", "IWM", "DIA"] as const)
      assert.equal(await verifyCftcOriginal(root, issued, fund), true);
    assert.equal(extractCftcChange(issued, "TLT"), null);
    assert.equal(await verifyCftcOriginal(root, issued, "TLT"), false);

    t.mock.timers.setTime(Date.parse(later));
    const repeated = await capture(root);
    assert.equal(extractCftcChange(repeated, "SPY")?.releaseKey, change.releaseKey);
    const path = join(root, directory);
    const bodies = await readdir(join(path, "bodies")), deliveries = await readdir(join(path, "deliveries"));
    assert.equal(bodies.length, 1);
    assert.equal(deliveries.length, 2);
    assert.equal((await stat(join(path, "bodies", bodies[0]))).mode & 0o777, 0o600);
    const oldDelivery = await Promise.all(deliveries.map(async name => {
      const file = join(path, "deliveries", name);
      return { file, data: JSON.parse(await readFile(file, "utf8")) };
    })).then(rows => rows.find(row => row.data.receivedAt === at)!);
    assert.equal(oldDelivery.data.url, positioningURL());
    await rm(oldDelivery.file);
    assert.equal(await verifyCftcOriginal(root, issued, "MARKET"), false);
    assert.equal(await verifyCftcOriginal(root, repeated, "MARKET"), true);
    assert.equal((await readdir(join(path, "deliveries"))).length, 1);
  });
});

test("a valid hash alone cannot authorize a different series, cohort, scope, publication clock or cutoff", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  await isolated(async root => {
    const issued = await capture(root);
    const spy = issued.signals.find(s => s.id === "cftc-13874A-asset")!;
    for (const altered of [
      { ...spy, series: [{ ...spy.series[0], value: 90 }, spy.series[1]] },
      { ...spy, instruments: ["MARKET", "QQQ"] as typeof spy.instruments },
      { ...spy, source: { ...spy.source, releasedAt: "2026-11-06T20:29:59.000Z" } },
      { ...spy, source: { ...spy.source, vintageAt: "2026-11-06T20:35:59.000Z" } },
      { ...spy, source: { ...spy.source, url: positioningURL() } },
      { ...spy, source: { ...spy.source, sha256: "0".repeat(64) } },
      { ...spy, collectionNote: "retained during outage" },
    ]) assert.equal(await verifyCftcOriginal(root, { ...issued, signals: [altered] }, "SPY"), false);
    assert.equal(await verifyCftcOriginal(root, { ...issued, signals: [spy, spy] }, "SPY"), false);
    assert.equal(await verifyCftcOriginal(root, { ...issued, signals: [spy] }, "MARKET"), false);
    for (const cutoff of ["2026-11-06T22:44:59.999Z", "2026-11-17T00:00:00.001Z"])
      assert.equal(extractCftcChange({ ...issued, cutoff }, "SPY"), null);
    assert.ok(extractCftcChange({ ...issued, cutoff: "2026-11-17T00:00:00.000Z" }, "SPY"));
    t.mock.timers.setTime(Date.parse(later));
    const revised = sample();
    revised[1].asset_mgr_positions_long = "30";
    const next = await capture(root, revised);
    const mixed = { ...next, signals: next.signals.map(s => s.id === spy.id ? spy : s) };
    assert.ok(await verifyCftcOriginal(root, next, "MARKET"));
    assert.ok(await verifyCftcOriginal(root, issued, "MARKET"));
    assert.equal(extractCftcChange(mixed, "MARKET"), null);
    assert.equal(extractCftcChange(next, "SPY")?.releaseKey, extractCftcChange(issued, "SPY")?.releaseKey);
  });
});

test("invalid native pair or a damaged receipt suppresses qualification without changing context", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  await isolated(async root => {
    for (const rows of [
      sample().slice(1,2),
      [...sample().slice(0,2), sample()[0]],
      [{ ...sample()[0], ":updated_at": later }, sample()[1]],
      [{ ...sample()[0], ":created_at": "", ":updated_at": "" }, sample()[1]],
      [sample()[0], { ...sample()[1], asset_mgr_positions_long: "250" }],
    ]) assert.equal(await verifyCftcOriginal(root, await capture(root, rows), "SPY"), false);
    assert.deepEqual(await readdir(root), []);
    const issued = await capture(root);
    const path = join(root, directory, "bodies", extractCftcChange(issued, "SPY")!.sourceHash + ".json");
    await chmod(path, 0o644);
    assert.equal(await verifyCftcOriginal(root, issued, "SPY"), false);
    await chmod(path, 0o600);
    await writeFile(path, '"altered"');
    assert.equal(await verifyCftcOriginal(root, issued, "SPY"), false);
    t.mock.method(console, "error", () => {});
    assert.deepEqual(await capture(root), issued);
    assert.equal(await readFile(path, "utf8"), '"altered"');
  });
});
