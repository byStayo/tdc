import test, { type TestContext } from "node:test";
import { sentisenseCredential } from "../lib/consensus/sentisense.ts";

import assert from "node:assert/strict";
import { durableJSON } from "../lib/publication-storage.ts";
import { digest, validateSnapshot } from "../lib/consensus/history.ts";
import { freezeConsensus } from "../lib/consensus/as-issued.ts";
import { applyScoringPolicy, ENGINE_VERSION } from "../lib/consensus/engines/v2.ts";
import { exchangeCalendarVersion } from "../lib/consensus/exchange-calendar.ts";
import { FIRST_RATE_SOURCE } from "../lib/consensus/firstrate.ts";
import { MARKET_HISTORY_SOURCE } from "../lib/consensus/market-history-settlement.ts";
import { morningHourBoard, renderMorningHour } from "../lib/consensus/morning-hour-board.ts";
import { morningHourStudy, verifyMorningHourMethod } from "../lib/consensus/morning-hour-study.ts";
import { hourComparison, hourWindow, morningHourPoints } from "../lib/consensus/morning-hour-input.ts";
import { COMPLETED_EVALUATIONS, PUBLIC_OUTCOME_INDEX } from "../lib/consensus/outcome-ledger.ts";
import { recordPreopenReceipt } from "../lib/consensus/preopen-receipt.ts";
import { OUTCOME_PRICE_BASIS } from "../lib/consensus/price-basis.ts";
import { enrollWitnessedStudies, nativeStudyIntake, stageNativeStudyIntake } from "../lib/consensus/secondary-studies.ts";
import type { Outcome } from "../lib/consensus/types.ts";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { collectFreeRegularDaily, readVerifiedPrivateRegularDaily } from "../lib/consensus/free-regular-daily.ts";
import { MARKET_HISTORY_ETF_IDS } from "../lib/consensus/market-history-boundaries.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { effectiveStatus } from "../lib/consensus/engine.ts";
import { exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { missingSignals } from "../lib/consensus/registry.ts";
import { compareMorningCash, verifyMorningDistributions } from "../lib/consensus/morning-distribution-source.ts";
import { openingEvents, validateMorningDistributions } from "../lib/consensus/morning-distributions.ts";
import { measureMorningBars } from "../lib/consensus/morning-tape-bars.ts";
import { morningWindow, replaceMorningTape, tapeFund, validateMorningTape, TAPE_PREFIX } from "../lib/consensus/morning-tape.ts";
import { prepareReviewedMorningTape, diagnoseMorningPair } from "../lib/consensus/morning-tape-review.ts";
import { prepareMorningTape, readMorningTape, verifyMorningTape } from "../lib/consensus/morning-tape-source.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import type { Signal } from "../lib/consensus/types.ts";

const session = "2026-11-30", prior = "2026-11-27", at = session + "T12:48:00.000Z", open = session + "T14:30:00.000Z";
const minute = 60000;
const h = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const stamp = (m: number) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
function data(date = session, yesterday = prior) {
  const clock = exchangeSession(date)!, prev = exchangeSession(yesterday)!;
  const day = (date: string) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(date).getUTCDay()];
  const first = Date.parse(clock.openAt) - 330 * minute;
  const five = Array.from({ length: 36 }, (_, i) => ({
    timestamp: first + i * 5 * minute, session: "pre", date: stamp(240 + i * 5), adjusted: true,
    open: 101, high: 103, low: 100, close: i < 35 ? 101 : 102, volume: i < 24 ? 100 : 400,
  }));
  const minutes = (Date.parse(prev.closeAt) - Date.parse(prev.openAt)) / minute;
  const regular = Array.from({ length: minutes / 15 }, (_, i) => ({
    timestamp: Date.parse(prev.openAt) + i * 15 * minute, session: "regular", date: day(yesterday) + " " + stamp(570 + i * 15),
    adjusted: true, open: 102, high: 104, low: 99, close: 100, volume: 100,
  }));
  const long = five.filter((_, i) => i % 3 === 0).map((v, i) => ({
    ...v, date: day(date) + " " + v.date,
    volume: v.volume * 3, close: five[i * 3 + 2].close
  }));
  return { five, long, regular, ref: { session: yesterday, close: 100 } };
}
type Bundle = ReturnType<typeof data>;
function read({ five, long, regular, ref }: Bundle, date = session) {
  return measureMorningBars(date, five, [...regular, ...long], ref);
}

test("two granularities match the early window using the short Friday close, including a DST change", () => {
  const test = data();
  assert.equal(test.regular.length, 14);
  assert.deepEqual(read(test), [1, 1, 3, 67, 240, 415, 36]);
  const march = "2026-03-09";
  assert.equal(morningWindow(march + "T12:00:00.000Z")?.earliest, march + "T11:20:00.000Z");
  assert.deepEqual(read(data(march, "2026-03-06"), march), read(test));
  assert.equal(morningWindow(prior + "T13:00:00.000Z")?.opensAt, prior + "T14:30:00.000Z");
  assert.equal(morningWindow("2026-11-26T12:48:00.000Z"), null);
});

test("retain disclosed quiet intervals, omit all observations at or after 07:00 and never fill", () => {
  const r = data();
  r.five.shift(); r.long[0].volume -= 100;
  r.five.splice(8, 3); r.long.splice(3, 1);
  const values = read(r);
  assert.deepEqual(values, [1, 1, 3, 71, 245, 415, 32]);
  r.five.push({
    ...r.five.at(-1)!, date: "07:00", timestamp: Date.parse(session + "T12:00:00Z"),
    volume: 90000000, high: 99999, close: 99999
  });
  assert.deepEqual(read(r), values);
});

test("reject unmatched, malformed, out-of-session, unadjusted and ambiguous bars", () => {
  for (const edit of [
    (r: Bundle) => r.five.shift(),
    (r: Bundle) => r.long.pop(),
    (r: Bundle) => r.regular.pop(),
    (r: Bundle) => { r.five[0].date = "04:05"; },
    (r: Bundle) => { r.long[1].timestamp += minute; },
    (r: Bundle) => { r.long[1].adjusted = false; },
    (r: Bundle) => { r.long[2].close = 102; },
    (r: Bundle) => { r.five[4].low = 102; },
    (r: Bundle) => { r.five[4].low = 0; },
    (r: Bundle) => { r.long[0].session = "post"; },
    (r: Bundle) => { r.regular[1].session = "pre"; },
    (r: Bundle) => { r.ref.close += .01; },
    (r: Bundle) => { r.ref.session = "2026-11-25"; },
    (r: Bundle) => { r.five[1].volume = Number.MAX_SAFE_INTEGER; },
    (r: Bundle) => { r.long[1].volume -= 1; },
    (r: Bundle) => { r.long[1].volume += 3; },
    (r: Bundle) => { r.long[1].volume++; }, // 1 share on 7,200 exceeds the one basis point limit.
    (r: Bundle) => { r.five[2] = r.five[1]; },
    (r: Bundle) => { r.five.splice(12, 15); r.long.splice(4, 5); },
    (r: Bundle) => { r.five.splice(12, 12); r.long.splice(4, 4); },
  ]) {
    const r = data(); edit(r); assert.throws(() => read(r), String(edit));
  }
  const r = data();
  for (const row of [...r.five, ...r.long]) row.volume *= 10;
  r.long[0].volume += 2;
  assert.deepEqual(read(r), read(data()));
});

const panel = () => RANGE_FUNDS.map(f => tapeFund(f, read(data()), at, h(f), at));
test("the current-session gap closes only for verified funds and separately for a four-member equity group", () => {
  const r = panel();
  const start = missingSignals(at);
  const result = replaceMorningTape(start, r, at);
  assert.ok(!result.some(s => s.id === "premarket-bars"));
  assert.ok(result.some(s => s.id === "previous-premarket-bars"));
  const market = result.find(s => s.id === TAPE_PREFIX + "MARKET")!;
  assert.deepEqual(market.metrics.map(m => m.value), [4, 0, 4, 0, 4]);
  assert.deepEqual(replaceMorningTape(result, r, at), result);
  const missing = (rows: Signal[]) => rows.find(s => s.id === "premarket-bars")!.instruments;
  assert.deepEqual(missing(replaceMorningTape(start, r.slice(0, 4), at)), ["TLT"]);
  assert.deepEqual(missing(replaceMorningTape(start, r.slice(1), at)), ["MARKET", "SPY"]);
  for (const row of [...r, market]) {
    assert.deepEqual(row.scores, { daily: null, weekly: null, monthly: null });
    assert.deepEqual(row.directionalInstruments, []);
    assert.equal(effectiveStatus(row, "2026-11-30T14:29:59.999Z"), "available");
    assert.equal(effectiveStatus(row, open), "stale");
    validateSourceCitation(row.source.url);
  }
  assert.equal(missing(replaceMorningTape(result, [], open)).length, 6);
  assert.throws(() => validateMorningTape(result, at, open));
  assert.throws(() => validateMorningTape(result, prior + "T13:00:00.000Z"));
  assert.throws(() => validateSourceCitation(market.source.url + "?ticker=SPY"));
  for (const edit of [
    (s: Signal) => { s.instruments.push("TLT"); },
    (s: Signal) => { s.metrics[0].value++; },
    (s: Signal) => { s.scores.daily = .1; },
    (s: Signal) => { s.directionalInstruments = undefined; },
    (s: Signal) => { s.source.retrievedAt = session + "T12:19:59.999Z"; },
    (s: Signal) => { s.methodology = "other"; },
  ]) {
    const bad = structuredClone(result);
    edit(bad.find(s => s.id === TAPE_PREFIX + "SPY")!);
    assert.throws(() => validateMorningTape(bad, at));
  }
});

async function init(t: TestContext, temporary = false, timing?: { session: string; prior: string; at: string; registered?: string }) {
  const session = timing?.session ?? "2026-11-30", prior = timing?.prior ?? "2026-11-27";
  const at = timing?.at ?? session + "T12:48:00.000Z";
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(timing?.registered ?? at) });
  const root = await mkdtemp(join(tmpdir(), "tdc-early-chart-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, ".consensus/private-sentisense");
  await mkdir(folder, { mode: 0o700, recursive: true });
  await writeFile(join(folder, temporary ? "temporary-access.json" : "credentials.json"),
    JSON.stringify({ apiKey: "fixture", expiresAt: Date.now() / 1000 + 5000 }), { mode: 0o600 });
  const previous = process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(() => { if (previous !== undefined) process.env.SENTISENSE_API_KEY = previous; });
  if (timing?.registered) {
    await morningHourStudy.register(root);
    t.mock.timers.setTime(Date.parse(at));
  }
  await collectFreeRegularDaily(root, async input => {
    const symbol = new URL(String(input)).pathname.split("/").at(-2) as RangeFund;
    return new Response(JSON.stringify({
      timestamp: prior + "T05:00:00Z", symbol, symbol_id: MARKET_HISTORY_ETF_IDS[symbol],
      open: 100, high: 102, low: 98, close: 100, vwap: 100, volume: 8500, trade_count: 42, is_gap: false, gap_fill_method: 0
    }),
      {
        headers: {
          "content-type": "application/x-ndjson", date: new Date(at).toUTCString(), "x-session": "exchange America/New_York 00:00",
          "x-hours": "regular", "x-data-through": exchangeSession(prior)!.closeAt.replace(".000Z", "Z"), "x-feed": "consolidated",
          "x-format": "jsonl", "x-row-count": "1", "x-preview-limit": "100"
        }
      });
  });
  const counts: string[] = [], pauses: number[] = [];
  const pause = async (ms: number) => { pauses.push(ms); };
  const receive = async (path: string) => {
    counts.push(path); const { five, long, regular } = data(session, prior);
    const body = Buffer.from(JSON.stringify(path.endsWith("1D") ? five : [...regular, ...long]));
    return { body, temporary, sha256: h(body), retrievedAt: new Date().toISOString() };
  };
  const dir = join(folder, "morning-tape-v1");
  return { root, counts, pauses, receive, pause, dir, packet: (fund: string) => join(dir, session + "-" + fund + ".json") };
}

test("the same ex-date tape shows the effect of cash without rewriting a signal", async t => {
  const day = "2026-12-15", cutoff = day + "T12:48:00.000Z";
  const { root, receive, pause, packet } = await init(t, false, { session: day, prior: "2026-12-14",
    at: cutoff });
  const proof = await prepareMorningTape(root, { scheduled: true, receive, pause });
  assert.equal(proof.ready, 5);
  const {funds} = await readMorningTape(root, cutoff);
  const signals = replaceMorningTape([], funds, cutoff);
  const original = structuredClone(signals);
  const signal = signals.find(s => s.id === TAPE_PREFIX + "IWM")!;
  const tape = JSON.parse(await readFile(packet("IWM"), "utf8"));
  const refs = await readVerifiedPrivateRegularDaily(root, cutoff);
  const cash = { fund: "IWM" as const, session: day, pay: "2026-12-18", gross: "0.500000",
    retrievedAt: day + "T12:01:00.000Z", sha256: h("issuer proof") };
  const comparison = compareMorningCash(tape, refs, cash, signal, cutoff);
  // The fixture has a 101 first trade and a prior unadjusted close of 100.
  assert.equal(signal.metrics[0].value, 1);
  assert.equal(comparison.gapAfterCash, 1.5);
  assert.equal(compareMorningCash(tape, refs, {...cash, gross: "1.000000"}, signal, cutoff).gapAfterCash, 2);
  assert.deepEqual(signals, original);
  assert.deepEqual(Object.keys(comparison).sort(), ["fund","gapAfterCash","pay","retrievedAt","session","sha256"]);
  const view = { cutoff, issuedAt: cutoff, signals, morningDistributions: [comparison] };
  validateMorningDistributions(view);
  assert.deepEqual(openingEvents(cutoff).map(e => e.fund), ["IWM"]);
  assert.equal(openingEvents(day + "T14:30:00.000Z").length, 0);
  assert.equal(openingEvents("2026-12-14T12:45:00.000Z").length, 0);
  assert.deepEqual(openingEvents("2026-12-18T12:45:00.000Z").map(e=>e.fund), ["SPY", "DIA", "TLT"]);
  for (const extra of [{ gross: "0.500000" }, { gapAfterCash: 0 }, { gapAfterCash: 1.55 },
    { gapAfterCash: Infinity }, { sha256:"unknown" }, { retrievedAt:day+"T12:49:00.000Z" },
    { retrievedAt:"2026-12-14T23:59:59.999Z" }, { pay:"2026-12-19" }, { session:"2026-12-16" }]) {
    assert.throws(() => validateMorningDistributions({ ...view, morningDistributions:[{...comparison, ...extra}] }));
  }
  assert.throws(() => validateMorningDistributions({...view, issuedAt: day + "T14:30:00.000Z"}));
  assert.throws(() => validateMorningDistributions({...view, signals: signals.filter(s=>s !== signal)}));
  assert.throws(() => validateMorningDistributions({...view, morningDistributions:[comparison,comparison]}));
  for (const gross of ["100", "0", "-0.5", "0.4e1", "NaN", "", "101.20"])
    assert.throws(() => compareMorningCash(tape, refs, {...cash, gross}, signal, cutoff));
  assert.throws(() => compareMorningCash(tape, refs, cash, {...signal, summary:"different"}, cutoff));
  const shifted = structuredClone(refs);
  shifted.find(row=>row.fund==="IWM")!.bars.at(-1)!.close -= 0.5;
  assert.throws(() => compareMorningCash(tape, shifted, cash, signal, cutoff));
  tape.packet.five.base64 = "changed";
  assert.throws(() => compareMorningCash(tape, refs, cash, signal, cutoff));
  // An issued figure cannot be verified with only a chart and no issuer file.
  await assert.rejects(verifyMorningDistributions(root, view));
});

test("scheduled reads use configured access, preserve five separate originals and validate the source under lock", async t => {
  const { root, counts, pauses, receive, pause, packet } = await init(t);
  const opts = { scheduled: true, receive, pause };
  const proof = await prepareMorningTape(root, opts);
  assert.equal(proof.ready, 5);
  assert.deepEqual(pauses, new Array(10).fill(2700));
  assert.equal((await prepareMorningTape(root, opts)).ready, 5);
  assert.equal(counts.length, 10);
  const panel = await readMorningTape(root, at);
  const snapshot = { signals: replaceMorningTape([], panel.funds, at), cutoff: at, issuedAt: at };
  await verifyMorningTape(root, snapshot);
  assert.doesNotMatch(JSON.stringify(snapshot), /base64|timeframe=|fixture|volume":/);
  const payload = JSON.parse(await readFile(packet("DIA"), "utf8"));
  for (const tweak of [
    (p: typeof payload) => { p.fifteen.path = p.fifteen.path.replace("DIA", "TLT"); },
    (p: typeof payload) => { p.fifteen.base64 = p.five.base64; },
    (p: typeof payload) => { p.five.retrievedAt = session + "T12:18:00.000Z"; },
    (p: typeof payload) => { p.reference = h("other"); },
    (p: typeof payload) => { p.fund = "QQQ"; },
    (p: typeof payload) => { p.fifteen.retrievedAt = session + "T13:00:00.000Z"; },
  ]) {
    const p = structuredClone(payload.packet); tweak(p);
    await writeFile(packet("DIA"), JSON.stringify({ packet: p, sha256: h(JSON.stringify(p)) }));
    await assert.rejects(verifyMorningTape(root, snapshot));
    const partial = await readMorningTape(root, at);
    assert.deepEqual(partial.invalid, ["DIA"]); assert.equal(partial.funds.length, 4);
  }
  await writeFile(packet("DIA"), JSON.stringify(payload));
  await chmod(packet("DIA"), 0o644);
  await assert.rejects(verifyMorningTape(root, snapshot));
  assert.equal((await readMorningTape(root, open)).funds.length, 0);
});

test("temporary access needs a manual run and one dropped ETF cannot erase the others or exhaust the account", async t => {
  const { root, receive, pause, pauses, counts } = await init(t, true);
  const check = async (path: string) => {
    if (path.includes("=QQQ")) throw Error("provider failure");
    return receive(path);
  };
  assert.equal((await prepareMorningTape(root, { scheduled: true, receive, pause })).ready, 0);
  assert.equal(counts.length, 0);
  const opts = { scheduled: false, receive: check, pause };
  const result = await prepareMorningTape(root, opts);
  assert.equal(result.ready, 4);
  assert.equal(result.states.QQQ, "transport");
  assert.deepEqual(pauses, new Array(8).fill(6900));
  assert.equal((await prepareMorningTape(root, opts)).states.QQQ, "retry_later");
  t.mock.timers.tick(15 * minute);
  assert.equal((await prepareMorningTape(root, { ...opts, receive })).ready, 5);
  assert.equal(counts.length, 10);
  t.mock.timers.setTime(Date.parse(open));
  assert.equal((await prepareMorningTape(root, opts)).status, "outside_window");
});

test("two empty deliveries exhaust only the affected fund and survive another preparation", async t => {
  const { root, receive, pause, counts } = await init(t);
  const stale = async (path: string) => {
    const doc = await receive(path);
    if (!path.includes("=DIA")) return doc;
    const body = Buffer.from(JSON.stringify(data().regular));
    return { ...doc, body, sha256: h(body) };
  };
  const opts = { scheduled: true, receive: stale, pause };
  const first = await prepareMorningTape(root, opts);
  assert.equal(first.states.DIA, "waiting");
  assert.equal(first.ready, 4);
  t.mock.timers.tick(15 * minute);
  assert.equal((await prepareMorningTape(root, opts)).states.DIA, "waiting");
  assert.equal(counts.length, 12);
  t.mock.timers.tick(15 * minute);
  const final = await prepareMorningTape(root, { ...opts, receive });
  assert.equal(final.states.DIA, "attempts_used");
  assert.equal(final.ready, 4);
  assert.equal(counts.length, 12);
  const panel = await readMorningTape(root, new Date().toISOString());
  assert.equal(panel.funds.length, 4);
  assert.deepEqual(panel.invalid, []);
  assert.equal(replaceMorningTape([], panel.funds, at).some(s => s.id === "morning-tape-MARKET"), false);
});

for (const complete of [true, false]) {
  test("free retention on a manual capture requires ten independently checked charts • complete " + complete, async t => {
    const { root, receive, pause, counts } = await init(t, true);
    const folder = join(root, ".consensus/private-sentisense");
    await writeFile(join(folder, "temporary-access.json"),
      JSON.stringify({ apiKey: "ss_live_synthetic_only", expiresAt: Date.now() / 1000 + 5000 }), { mode: 0o600 });
    const result = await prepareMorningTape(root, {
      scheduled: false, pause, receive: async p => ({
        ...await receive(p), temporary: false, perMinute: !complete && p.endsWith("QQQ&timeframe=5D") ? 10 : 30,
      }),
    });
    assert.equal(result.ready, 5);
    assert.equal(counts.length, 10);
    assert.equal((await sentisenseCredential(folder)).access, complete ? "configured" : "temporary");
  });
}


test("the morning comparison has an earlier registration deadline than the opening bell in both seasons", () => {
  for (const [day, start, at] of [
    ["2026-12-14", "11:00", "12:45"], ["2027-07-06", "10:00", "11:45"]
  ]) {
    const cutoff = day + "T" + at + ":00.000Z", registered = day + "T" + start + ":00.000Z";
    const view = { cutoff, issuedAt: cutoff, signals: [] };
    assert.equal(hourWindow(view, day, registered), null);
    assert.equal(hourWindow(view, day, new Date(Date.parse(registered) - 1).toISOString())?.start, Date.parse(registered));
    assert.equal(hourWindow({ ...view, issuedAt: exchangeSession(day)!.openAt }, day, prior + "T20:00:00.000Z"), null);
  }
  const stamp = "2027-11-26T12:45:00.000Z";
  assert.equal(hourWindow({ cutoff: stamp, issuedAt: stamp, signals: [] }, "2027-11-26", at), null);
});

test("a quiet quarter can still inform the public chart but never enters the one-hour comparison", async t => {
  const session = "2026-12-14", prior = "2026-12-11", cutoff = session + "T12:48:00.000Z";
  const registered = session + "T10:25:00.000Z";
  const { root, pause, receive, packet } = await init(t, false, { session, prior, at: cutoff, registered });
  const missingQuarter = async (path: string) => {
    const doc = await receive(path);
    const bars = JSON.parse(doc.body.toString()) as { timestamp: number }[];
    const start = Date.parse(session + "T11:15:00.000Z");
    const body = Buffer.from(JSON.stringify(bars.filter(b => b.timestamp < start || b.timestamp >= start + 15 * minute)));
    return { ...doc, body, sha256: h(body) };
  };
  assert.equal((await prepareMorningTape(root, { scheduled: true, pause, receive: missingQuarter })).ready, 5);
  const funds = (await readMorningTape(root, cutoff)).funds;
  const signals = replaceMorningTape([], funds, cutoff);
  const receipt = JSON.parse(await readFile(packet("IWM"), "utf8"));
  const refs = await readVerifiedPrivateRegularDaily(root, cutoff);
  assert.ok(signals.some(s => s.id === TAPE_PREFIX + "IWM"));
  assert.equal(hourComparison(receipt, refs, { cutoff, issuedAt: cutoff, signals }, "IWM", session, registered), null);
});

test("five synthetic morning readings enroll on the public witness only, then use their first qualified settlements", async t => {
  const session = "2026-12-14", prior = "2026-12-11", cutoff = session + "T12:48:00.000Z";
  const registered = session + "T10:25:00.000Z";
  const { root, pause, receive, packet, counts } = await init(t, false, { session, prior, at: cutoff, registered });
  await verifyMorningHourMethod();
  const { registeredAt } = await morningHourStudy.register(root);
  assert.equal(registeredAt, registered);
  assert.equal((await prepareMorningTape(root, { scheduled: true, pause, receive })).ready, 5);
  const funds = (await readMorningTape(root, cutoff)).funds;
  const signals = replaceMorningTape([], funds, cutoff);
  const issuedAt = session + "T13:01:00.000Z", edition = issuedAt.replace(/[:.]/g, "-");
  const snapshot = freezeConsensus(applyScoringPolicy({
    schemaVersion: 1, id: edition, issuedAt, cutoff, origin: "prospective", engineVersion: ENGINE_VERSION,
    signals, catalysts: [], sourcesAttempted: signals.length, collectionErrors: [],
  }));
  validateSnapshot(snapshot, "archive");
  const file = join(root, "public/consensus", edition + ".json");
  const history = [{ id: edition, issuedAt, engineVersion: ENGINE_VERSION, sha256: digest(snapshot) }];
  await durableJSON(file, snapshot);
  await durableJSON(join(root, "public/consensus/index.json"), history);
  await durableJSON(join(root, PUBLIC_OUTCOME_INDEX), []);
  t.mock.timers.setTime(Date.parse(session + "T13:06:00.000Z"));
  const report = () => morningHourBoard(root, edition, new Date().toISOString());
  await assert.rejects(morningHourStudy.enroll(root, session, edition), /pre-open/);
  assert.ok((await report())?.rows.every(r => r.state === "verify"));
  await recordPreopenReceipt(root, session, edition, await readFile(file), Buffer.from(JSON.stringify(history)), session + "T13:05:00.000Z");
  const points = await morningHourPoints(root, session, edition, undefined, registered);
  assert.equal(points.length, 5);
  assert.ok(points.every(p => p.candidate === 99 && p.control === 1 && p.observedThrough === cutoff));
  assert.deepEqual(await morningHourPoints(root, session, edition, undefined, session + "T11:00:00.000Z"), []);
  const check = await enrollWitnessedStudies(root, session, edition);
  assert.equal(check.sameMorning.enrolled, 5);
  const witnessed = await report();
  assert.equal(witnessed?.enrolled, 5);
  assert.ok(witnessed?.rows.every(r => r.state === "witnessed"));
  const independent = () => JSON.parse(execFileSync("python3", ["-B", "-c", `
import json, runpy, sys
from datetime import datetime
from pathlib import Path
verify=runpy.run_path("scripts/verify-morning-hour.py")["verify_issue"]
class Clock(datetime):
    @classmethod
    def now(cls,tz=None):
        return datetime.fromisoformat("2026-12-14T13:06:00+00:00")
base=Path(sys.argv[1])
private=base/".consensus"
verify.__globals__.update(BASE=base, PRIVATE=private, datetime=Clock,
    CHARTS=private/"private-sentisense", TEST=private/"private-morning-hour-study/v1")
print(json.dumps(verify(sys.argv[2])))
`, root, edition], { encoding: "utf8", stdio: "pipe" }));
  assert.deepEqual(independent(), { edition, verified: RANGE_FUNDS, unavailable: [] });
  const html = renderMorningHour(witnessed);
  assert.match(html, /5 of 5 funds recorded/);
  assert.doesNotMatch(html, /[0-9a-f]{64}|sourceSeal|candidate|private-labels|synthetic/);
  assert.equal(check.trials.enrolled, 0);
  const corrupt = packet("IWM");
  const bytes = await readFile(corrupt);
  const changed = JSON.parse(bytes.toString());
  changed.packet.fifteen.sha256 = "0".repeat(64);
  await durableJSON(corrupt, changed);
  let failures = 0;
  assert.equal((await morningHourPoints(root, session, edition, undefined, registered, () => failures++)).length, 4);
  assert.equal(failures, 1);
  await assert.rejects(morningHourPoints(root, session, edition, "IWM", registered));
  assert.throws(independent);
  const damaged = await report();
  assert.equal(damaged?.review, 1);
  assert.equal(damaged?.enrolled, 4);
  assert.equal(damaged?.rows.find(c => c.fund === "IWM")?.counts, null);
  await writeFile(corrupt, bytes, { mode: 0o600 });
  const transaction = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const dates = exchangeSession(session)!;
  const read: string[] = [];
  const prices: Outcome[] = RANGE_FUNDS.map(instrument => ({
    instrument, snapshotId: edition, issuedAt, engineVersion: ENGINE_VERSION, horizon: "daily",
    calendarVersion: exchangeCalendarVersion(session, session), entryAt: dates.openAt, exitAt: dates.closeAt,
    entry: 100, exit: 101, get returnPct() { read.push(instrument); return 1; },
    predictedScore: null, predictedProbability: null, abstained: true, directionCorrect: null, adjustment: OUTCOME_PRICE_BASIS,
    source: instrument === "TLT" ? MARKET_HISTORY_SOURCE : FIRST_RATE_SOURCE,
  }));
  const journal = { schemaVersion: 1, id: transaction, synthetic: true };
  await durableJSON(join(root, ".consensus/evaluation-transaction.json"), journal);
  const admit = () => stageNativeStudyIntake(root, transaction, nativeStudyIntake(0, history, []), prices);
  await admit();
  assert.equal(read.length, 0);
  t.mock.timers.setTime(Date.parse(session + "T21:05:00.000Z"));
  assert.ok((await report())?.rows.every(r => r.state === "waiting"));
  await admit();
  assert.deepEqual(read, RANGE_FUNDS);
  await durableJSON(join(root, COMPLETED_EVALUATIONS, transaction + ".json"), journal);
  await durableJSON(join(root, PUBLIC_OUTCOME_INDEX), RANGE_FUNDS.map(instrument => ({
    snapshotId: edition, instrument, horizon: "daily", engineVersion: ENGINE_VERSION
  })));
  const final = await morningHourStudy.status(root, true);
  assert.ok((await report())?.rows.every(r => r.state === "admitted" && r.counts?.train === 1));
  assert.equal(final.cohorts.length, 5);
  assert.ok(final.cohorts.every(c => c.stage === "collecting_train" && "train" in c && c.train === 1));
  assert.equal(counts.length, 10);
  assert.equal(final.automaticPromotion, false);
});

test("a rejected pair reports only counts and its failed check, using the original ten requests", async t => {
  const { root, receive, pause, counts, packet } = await init(t);
  const reviewed = await prepareReviewedMorningTape(root, {
    scheduled: true, pause, receive: async route => {
      const answer = await receive(route);
      if (!route.includes("=DIA&")) return answer;
      const rows = JSON.parse(answer.body.toString());
      const opening = data().five[0].timestamp;
      const body = Buffer.from(JSON.stringify(rows.filter((r: {timestamp:number}) =>
        r.timestamp < opening || r.timestamp >= opening + 15 * minute)));
      return { ...answer, body, sha256: h(body) };
    }
  });
  assert.equal(reviewed.ready, 4);
  assert.equal(reviewed.states.DIA, "source_review");
  assert.ok("diagnostics" in reviewed);
  assert.deepEqual(reviewed.diagnostics, {
    DIA: { reason: "time_coverage", shortQuarters: 11, longQuarters: 11, commonQuarters: 11,
      openingQuarter: false, closingQuarter: true, lastHour: 4 }
  });
  assert.equal(counts.length, 10);
  await assert.rejects(readFile(packet("DIA")), { code: "ENOENT" });
  const again = await prepareReviewedMorningTape(root, { scheduled: true, receive, pause });
  assert.equal(again.states.DIA, "retry_later");
  assert.equal(counts.length, 10);
  t.mock.timers.tick(15 * minute);
  const recovered = await prepareReviewedMorningTape(root, { scheduled: true, receive, pause });
  assert.equal(recovered.ready, 5);
  assert.equal(counts.length, 12);
  assert.ok(!("diagnostics" in recovered));
});

test("a rejected chart identifies price, volume, clock or integrity issues without retaining contents", () => {
  const q = data();
  const prior = { ...q.ref, retrievedAt: at };
  const doc = (items: unknown) => {
    const body = Buffer.from(JSON.stringify(items));
    return { body, sha256: h(body), retrievedAt: at };
  };
  function reason() {
    return diagnoseMorningPair({ short: doc(q.five), long: doc([...q.regular, ...q.long]) }, prior, at).reason;
  }
  q.long[2].high++;
  assert.equal(reason(), "quarter_prices");
  q.long[2].high--;
  q.long[3].volume += 4;
  assert.equal(reason(), "quarter_volume");
  q.long[3].volume -= 4;
  q.regular.at(-1)!.close++;
  assert.equal(reason(), "previous_close");
  const pair = { short: doc(q.five), long: doc(q.long) };
  pair.short.body = Buffer.from("irrelevant text content");
  assert.deepEqual(diagnoseMorningPair(pair, prior, at), { reason: "response_integrity" });
  pair.short.retrievedAt = open;
  assert.deepEqual(diagnoseMorningPair(pair, prior, at), { reason: "receipt_clock" });
});

test("iShares opening checks follow the reviewed 2027 ex-dates, never payment days or an extrapolated monthly pattern",()=>{
  const pairs=[
    ["2027-02-01","TLT","2027-02-04"],["2027-03-16","IWM","2027-03-19"],
    ["2027-06-10","IWM","2027-06-16"],["2027-09-14","IWM","2027-09-17"],
    ["2027-12-01","TLT","2027-12-06"],["2027-12-14","IWM","2027-12-17"],
    ["2027-12-17","TLT","2027-12-22"]
  ];
  for(const [date,fund,pay] of pairs)
    assert.deepEqual(openingEvents(date+"T12:48:00.000Z"),[{fund,ex:date,pay,optional:false}]);
  for(const date of ["2027-01-04","2027-01-29","2027-02-04","2027-03-19","2027-09-09","2028-01-04"])
    assert.deepEqual(openingEvents(date+"T12:48:00.000Z"),[]);
  assert.deepEqual(openingEvents("2027-12-30T12:48:00.000Z").map(r=>[r.fund,r.pay,r.optional]),
    [["IWM","2028-01-04",true],["TLT","2028-01-04",true]]);
  assert.deepEqual(openingEvents("2027-12-30T14:30:00.000Z"),[]);
});
