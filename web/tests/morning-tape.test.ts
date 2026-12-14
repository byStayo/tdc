import test, { type TestContext } from "node:test";
import { sentisenseCredential } from "../lib/consensus/sentisense.ts";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { collectFreeRegularDaily } from "../lib/consensus/free-regular-daily.ts";
import { MARKET_HISTORY_ETF_IDS } from "../lib/consensus/market-history-boundaries.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { effectiveStatus } from "../lib/consensus/engine.ts";
import { exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { missingSignals } from "../lib/consensus/registry.ts";
import { measureMorningBars } from "../lib/consensus/morning-tape-bars.ts";
import { morningWindow, replaceMorningTape, tapeFund, validateMorningTape, TAPE_PREFIX } from "../lib/consensus/morning-tape.ts";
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

async function init(t: TestContext, temporary = false) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  const root = await mkdtemp(join(tmpdir(), "tdc-early-chart-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, ".consensus/private-sentisense");
  await mkdir(folder, { mode: 0o700, recursive: true });
  await writeFile(join(folder, temporary ? "temporary-access.json" : "credentials.json"),
    JSON.stringify({ apiKey: "fixture", expiresAt: Date.now() / 1000 + 5000 }), { mode: 0o600 });
  const previous = process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(() => { if (previous !== undefined) process.env.SENTISENSE_API_KEY = previous; });
  await collectFreeRegularDaily(root, async input => {
    const symbol = new URL(String(input)).pathname.split("/").at(-2) as RangeFund;
    return new Response(JSON.stringify({
      timestamp: prior + "T05:00:00Z", symbol, symbol_id: MARKET_HISTORY_ETF_IDS[symbol],
      open: 100, high: 102, low: 98, close: 100, vwap: 100, volume: 8500, trade_count: 42, is_gap: false, gap_fill_method: 0
    }),
      {
        headers: {
          "content-type": "application/x-ndjson", date: new Date(at).toUTCString(), "x-session": "exchange America/New_York 00:00",
          "x-hours": "regular", "x-data-through": prior + "T18:00:00Z", "x-feed": "consolidated",
          "x-format": "jsonl", "x-row-count": "1", "x-preview-limit": "100"
        }
      });
  });
  const counts: string[] = [], pauses: number[] = [];
  const pause = async (ms: number) => { pauses.push(ms); };
  const receive = async (path: string) => {
    counts.push(path); const { five, long, regular } = data();
    const body = Buffer.from(JSON.stringify(path.endsWith("1D") ? five : [...regular, ...long]));
    return { body, temporary, sha256: h(body), retrievedAt: new Date().toISOString() };
  };
  const dir = join(folder, "morning-tape-v1");
  return { root, counts, pauses, receive, pause, dir, packet: (fund: string) => join(dir, session + "-" + fund + ".json") };
}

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
