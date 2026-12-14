import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { effectiveStatus } from "../lib/consensus/engine.ts";
import {
  comparisonRow, compareRegularSession, readRegularComparisons, tltMomentumFromProof,
  verifyRegularComparisons, verifyTltMomentum
} from "../lib/consensus/momentum-source.ts";
import { closingChart, collectTltControl, readClosingChart } from "../lib/consensus/morning-tape-source.ts";
import { validateRegularComparisons } from "../lib/consensus/regular-comparison.ts";
import { missingSignals } from "../lib/consensus/registry.ts";
import { regularChartValues, regularChartSignal } from "../lib/consensus/regular-chart.ts";
import type { ChartEvidence } from "../lib/consensus/regular-chart-source.ts";
import { RANGE_POLICY_V2, type SessionRange, type SessionRanges } from "../lib/consensus/regular-session-range.ts";
import { replaceTltMomentum, TLT_MOMENTUM, validateTltMomentum } from "../lib/consensus/tlt-momentum.ts";
import type { Signal, Snapshot } from "../lib/consensus/types.ts";

const hash = (text: Buffer) => createHash("sha256").update(text).digest("hex");
const day = "2026-12-11", times = exchangeSession(day)!;
const at = "2026-12-14T12:45:00.000Z", checked = "2026-12-13T17:00:00.000Z";
const dates = exchangeSessions("2026-11-12", day);
const stamp = (n: number) => String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");

function intraday(open = 120.003) {
  return Array.from({ length: 26 }, (_, i) => ({
    timestamp: Date.parse(times.openAt) + i * 900_000, date: "Fri " + stamp(570 + 15 * i),
    session: "regular", adjusted: true, open: i ? 120 : open,
    high: i < 4 ? 121 : 122, low: i < 4 ? 119 : 118,
    close: i < 4 ? 120.6 : 121.1, volume: 4200,
  }));
}
function delivery(data = intraday()) {
  const body = Buffer.from(JSON.stringify(data));
  return {
    path: "stocks/chart?ticker=TLT&timeframe=5D", retrievedAt: at,
    sha256: hash(body), base64: body.toString("base64")
  };
}
function evidence(): ChartEvidence {
  const raw = dates.map((session, i) => ({
    session, open: 100 + i, high: 102 + i, low: 98 + i,
    close: i === 20 ? 121.1 : 100 + i, volume: 5000, trade_count: 100
  }));
  const firstHour = { open: 120, high: 121, low: 119, close: 120.6 };
  const cash = [{ session: "2026-12-01", amount: .36 }];
  const signal = regularChartSignal("TLT", day, regularChartValues(raw, raw, cash, firstHour),
    checked, "a".repeat(64), at);
  return { raw, firstHour, cash, signal, verifiedAt: checked };
}
const control = () => closingChart(delivery(), "TLT", at);
const range: SessionRange = {
  fund: "TLT", session: day, closeFifth: 4, verifiedAt: checked,
  observedAt: times.closeAt, source: "market-history", receiptSha256: "b".repeat(64)
};
const ranges: SessionRanges = { method: RANGE_POLICY_V2, rows: [range] };
const reading = () => tltMomentumFromProof(evidence(), control(), range, at);
const fixture = (): Snapshot => {
  const missing = missingSignals(at).find(s => s.id === "daily-prices")!;
  missing.instruments = ["TLT"];
  return {
    signals: [missing, evidence().signal], cutoff: at, issuedAt: at,
    collectionErrors: ["other", "daily-prices: TLT"], regularSessionRanges: ranges
  } as Snapshot;
};

test("twenty adjusted sessions, 26 independent intervals and a separate first hour yield five metrics and no votes", () => {
  const c = evidence(), ref = control();
  const result = compareRegularSession(c, ref, at);
  assert.deepEqual(result.cashDates, ["2026-12-01"]);
  assert.equal(result.closeFifth, 4);
  assert.equal(result.values.length, 5);
  assert.equal(result.values[0], .9);
  assert.equal(result.values[1], 1.8);
  assert.equal(result.values[2], 5.3);
  assert.equal(result.values[3], 21.5);
  assert.ok(Math.abs(result.openDifferenceBps - .25) < 1e-9);
  const r = reading();
  assert.equal(r.source.observedAt, times.closeAt);
  assert.equal(r.source.retrievedAt, at);
  assert.deepEqual(r.directionalInstruments, []);
  assert.deepEqual(Object.values(r.scores), [null, null, null]);
  assert.equal(effectiveStatus(r, "2026-12-14T20:59:59.999Z"), "available");
  assert.equal(effectiveStatus(r, "2026-12-14T21:00:00.000Z"), "stale");
  assert.doesNotMatch(JSON.stringify(r), /120\.003|121\.1|trade_count|base64|timeframe=|[Oo]penDifferenceBps/);
});

test("gaps, extra intervals, wrong ticker, changed receipt, false clocks and unsupported share bases are rejected", () => {
  for (const edit of [
    (v: ReturnType<typeof intraday>) => { v.splice(3, 1); },
    (v: ReturnType<typeof intraday>) => { v.push(v.at(-1)!); },
    (v: ReturnType<typeof intraday>) => { v[5].session = "pre"; },
    (v: ReturnType<typeof intraday>) => { v[24].date = "Mon 15:30"; },
    (v: ReturnType<typeof intraday>) => { v[0].adjusted = false; },
    (v: ReturnType<typeof intraday>) => { v[3].volume = 0; },
    (v: ReturnType<typeof intraday>) => { v[15].timestamp++; }
  ]) {
    const rows = intraday(); edit(rows);
    assert.throws(() => closingChart(delivery(rows), "TLT", at));
  }
  for (const override of [
    { path: delivery().path.replace("TLT", "SPY") }, { sha256: "e".repeat(64) },
    { retrievedAt: "2026-12-11T21:19:59.999Z" }, { retrievedAt: "2026-12-14T12:45:01.000Z" }
  ]) assert.throws(() => closingChart({ ...delivery(), ...override }, "TLT", at));
  assert.throws(() => closingChart({ ...delivery(), retrievedAt: "2026-11-28T21:40:00.000Z" }, "TLT", "2026-11-30T12:00:00.000Z"));
});

test("the full and first-hour results are bound to original levels, direction, cash and exchange dates", () => {
  const c = evidence(), ref = control();
  for (const part of ["firstHour", "full"] as const) for (const field of ["high", "low", "close"] as const) {
    const tampered = structuredClone(ref); tampered[part][field] += .0001;
    assert.throws(() => compareRegularSession(c, tampered, at));
  }
  const changed = (open: number) => closingChart(delivery(intraday(open)), "TLT", at);
  assert.throws(() => compareRegularSession(c, changed(120.04), at));
  assert.throws(() => compareRegularSession(c, changed(119.96), at));
  assert.throws(() => compareRegularSession(c, changed(120.03), at.replace("12:45", "12:44")));
  // A small, in-tolerance open still fails when the published change rounds differently.
  const close = evidence();
  close.raw[20].close = 121.14;
  const crossing = intraday(120.03);
  crossing[25].close = 121.14;
  assert.throws(() => compareRegularSession(close, closingChart(delivery(crossing), "TLT", at), at), /displayed/);
  const flat = evidence(); flat.firstHour.close = 120.001;
  const reversed = control(); reversed.firstHour.close = 120.001;
  assert.throws(() => compareRegularSession(flat, reversed, at), /opening/);
  assert.throws(() => compareRegularSession({ ...c, cash: [] }, ref, at), /Cash/);
  assert.throws(() => compareRegularSession({ ...c, raw: c.raw.slice(1) }, ref, at));
  assert.throws(() => compareRegularSession(c, { ...ref, fund: "SPY" }, at));
  assert.throws(() => tltMomentumFromProof(c, ref, { ...range, closeFifth: 5 }, at));
});

test("a scoped update can remove only the TLT gap and restores it if any required leg is lost", () => {
  const base = fixture();
  const row = reading();
  const full = replaceTltMomentum(base, row);
  assert.equal(full.signals.some(s => s.id === "daily-prices"), false);
  assert.deepEqual(full.collectionErrors, ["other"]);
  assert.deepEqual(replaceTltMomentum(full, row), full);
  assert.deepEqual(replaceTltMomentum(full, null).signals.find(s => s.id === "daily-prices")!.instruments, ["TLT"]);
  base.signals[0].instruments = ["MARKET", "IWM", "TLT"];
  const other = replaceTltMomentum(base, row);
  assert.deepEqual(other.signals.find(s => s.id === "daily-prices")!.instruments, ["MARKET", "IWM"]);
  assert.equal(other.collectionErrors.length, 2);
  assert.deepEqual(base.signals[0].instruments, ["MARKET", "IWM", "TLT"]);
  for (const tamper of [
    (r: Signal) => { r.scores.daily = .2; }, (r: Signal) => { r.metrics[3].value++; },
    (r: Signal) => { r.instruments.push("MARKET"); }, (r: Signal) => { r.source.url += "other"; },
    (r: Signal) => { r.source.sha256 = null; }, (r: Signal) => { r.methodology = ""; }
  ]) {
    const altered = structuredClone(full);
    tamper(altered.signals.find(s => s.id === TLT_MOMENTUM)!);
    assert.throws(() => validateTltMomentum(altered));
  }
  assert.throws(() => validateTltMomentum({ ...full, regularSessionRanges: undefined }));
  assert.throws(() => validateTltMomentum({ ...full, signals: [row] }));
  assert.throws(() => validateTltMomentum({ ...full, signals: [...full.signals, row] }));
  assert.throws(() => validateTltMomentum({ ...full, signals: [...full.signals, base.signals[0]] }));
});

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  const root = await mkdtemp(join(tmpdir(), "tdc-regular-price-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, ".consensus/private-sentisense");
  await mkdir(dir, { mode: 0o700, recursive: true });
  const old = process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(() => { if (old !== undefined) process.env.SENTISENSE_API_KEY = old; });
  await writeFile(join(dir, "credentials.json"), JSON.stringify({ apiKey: "fixture" }), { mode: 0o600 });
  let calls = 0;
  const receive = async (path: string) => {
    assert.equal(path, delivery().path); calls++;
    const body = Buffer.from(delivery().base64, "base64");
    return { body, temporary: false, sha256: hash(body), retrievedAt: at };
  };
  return { root, count: () => calls, receive, file: join(dir, "intraday-review/TLT-5D-2026-12-14.json") };
}

test("fallback preserves the first delivery and requires private originals for the day, time and range", async t => {
  const { root, count, receive, file } = await setup(t);
  assert.equal(await readClosingChart(root, "TLT", at), null);
  assert.equal(await collectTltControl(root, receive), "stored");
  assert.equal(await collectTltControl(root, receive), "stored");
  assert.equal(count(), 1);
  assert.deepEqual(await readClosingChart(root, "TLT", at), control());
  assert.equal(await readClosingChart(root, "DIA", at), null);
  assert.equal(await readClosingChart(root, "TLT", "2026-12-14T12:44:59.999Z"), null);
  assert.equal(await readClosingChart(root, "TLT", "2026-12-15T12:45:00.000Z"), null);
  await assert.rejects(verifyTltMomentum(root, [reading()], [evidence()], ranges, at));
  await chmod(file, 0o644);
  await assert.rejects(collectTltControl(root, receive));
  await chmod(file, 0o600);
  await writeFile(file, JSON.stringify({ ...delivery(), retrievedAt: checked }));
  await assert.rejects(readClosingChart(root, "TLT", at), /Misdated/);
  await writeFile(file, JSON.stringify({ ...delivery(), sha256: "f".repeat(64) }));
  await assert.rejects(collectTltControl(root, receive));
  assert.equal(count(), 1);
});

test("a failed fallback is bounded across runs and a valid original is still required", async t => {
  const { root, count, receive } = await setup(t);
  let calls = 0;
  await assert.rejects(collectTltControl(root, async () => { calls++; throw Error("unavailable"); }));
  assert.equal(await collectTltControl(root, receive), "attempted");
  assert.equal(count(), 0);
  assert.equal(calls, 1);
  assert.equal(await readClosingChart(root, "TLT", at), null);
  await assert.rejects(verifyTltMomentum(root, [reading()], [evidence()], ranges, at));
});

test("the five-fund comparison stays aligned with its chart and cannot carry raw values or redated evidence", async t => {
  const { root, receive } = await setup(t);
  await collectTltControl(root, receive);
  const proof = evidence(), row = comparisonRow(proof, control(), at);
  const rows = await readRegularComparisons(root, [proof], at, () => assert.fail("not verified"));
  assert.deepEqual(rows, [row]);
  const view = { ...replaceTltMomentum(fixture(), reading()), regularComparisons: rows };
  validateRegularComparisons(view);
  await verifyRegularComparisons(root, [proof], at, rows);
  assert.throws(() => validateRegularComparisons({ ...view, regularComparisons: undefined }));
  assert.throws(() => validateRegularComparisons({ ...view, regularComparisons: [row, row] }));
  assert.throws(() => validateRegularComparisons({ ...view, signals: [] }));
  for (const bad of [
    { ...row, openToClose: .6 }, { ...row, oneSession: NaN }, { ...row, open: 120 }, { ...row, latestInputAt: "2026-12-15T00:00:00.000Z" },
    { ...row, fiveSessions: -2.01 }, { ...row, session: "2026-12-10" }, { ...row, sha256: "0" }
  ]) assert.throws(() => validateRegularComparisons({ ...view, regularComparisons: [bad] }));
  await assert.rejects(verifyRegularComparisons(root, [proof], at, [{ ...row, sha256: "c".repeat(64) }]));
  await assert.rejects(verifyRegularComparisons(root, [proof], at, [{ ...row, firstHourMoveAgrees: false }]));
  assert.doesNotMatch(JSON.stringify(row), /120\.003|121\.1|trade_count|base64|timeframe=|[Oo]penDifferenceBps/);
});

test("a discrepancy in the unused first-hour return is recorded even when displayed measures agree", () => {
  const c = evidence();
  const a = control();
  c.firstHour.close = 120.061;
  a.firstHour.close = 120.061;
  assert.equal(comparisonRow(c, a, at).firstHourMoveAgrees, false);
});

test("the roadmap separates a verified chart, independent prices, pre-open observations and clock closure", async () => {
  const { issuedPriceChecks } = await import("../lib/consensus/issued-price-checks.ts");
  const { tapeFund, replaceMorningTape } = await import("../lib/consensus/morning-tape.ts");
  const noon = fixture();
  const chart = issuedPriceChecks(noon);
  assert.equal(chart.session, day);
  assert.equal(chart.earlySession, "2026-12-14");
  assert.deepEqual(chart.funds.at(-1), {fund:"TLT",adjusted:true,secondFeed:false,early:false});
  const early = tapeFund("SPY",[.1, .6, 1, 36, 240, 415, 36],at,"a".repeat(64),at);
  const view = replaceTltMomentum(noon,reading());
  view.regularComparisons=[comparisonRow(evidence(),control(),at)];
  view.signals=replaceMorningTape(view.signals,[early],at);
  const panel=issuedPriceChecks(view);
  assert.deepEqual(panel.funds[0], {fund:"SPY",adjusted:false,secondFeed:false,early:true});
  assert.deepEqual(panel.funds.at(-1), {fund:"TLT",adjusted:true,secondFeed:true,early:false});
  assert.deepEqual(panel.funds.map(f=>f.fund),["SPY","QQQ","IWM","DIA","TLT"]);
  assert.doesNotMatch(JSON.stringify(panel), /sha256|base64|price|volume|openToClose|retrievedAt/);
  const outside = issuedPriceChecks({...noon,cutoff:checked,issuedAt:checked});
  assert.equal(outside.earlySession,null);
  assert.ok(outside.funds.every(f=>f.early===null));
  const bad=structuredClone(view);
  bad.regularComparisons![0].session="2026-12-10";
  assert.throws(()=>issuedPriceChecks(bad));
});
