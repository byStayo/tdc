import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compareEarlySlots, reviewEarlyDelivery } from "../lib/consensus/early-delivery-review.ts";
import { renderEarlyDelivery } from "../lib/consensus/morning-hour-board.ts";
import { collectPriorPremarketEvidence, loadPriorPremarketEvidence, readEarlyMinuteOffsets, readPremarketMinuteOffsets } from "../lib/consensus/prior-premarket-evidence.ts";
import { MARKET_HISTORY_ETF_IDS } from "../lib/consensus/market-history-boundaries.ts";
import type { RangeFund } from "../lib/consensus/regular-session-range.ts";

const summer = "2026-07-11T12:30:00.000Z";
const winter = "2026-12-12T23:58:19.900Z";
const fixed = () => winter;
function fixture(at: string, failure = ""): typeof fetch {
  const day = at === winter ? "2026-12-11" : "2026-07-10";
  const first = Date.parse(day + (at === winter ? "T09:00:00Z" : "T08:00:00Z"));
  const bell = first + 330 * 60_000;
  const iso = (n: number) => new Date(n).toISOString();
  return async (input, init) => {
    const u = new URL(String(input));
    assert.equal(u.origin, "https://getmarkethistory.com");
    assert.ok(u.pathname.startsWith("/api/v1/"));
    assert.equal(u.searchParams.get("hours"), "extended");
    assert.equal(init?.credentials, "omit");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    const ticker = u.pathname.split("/").at(-2)! as RangeFund;
    const common = { date: new Date(at).toUTCString(), "x-feed": "consolidated" };
    if (u.pathname.endsWith("/gaps")) {
      assert.equal(u.searchParams.get("start"), iso(first));
      assert.equal(u.searchParams.get("end"), iso(bell - 60_000));
      return Response.json({ ticker, dataset: "stocks/us", timeframe: "1m", feed: "consolidated",
        hours: failure === "map" ? "regular" : "extended", reliable: true, witness: "iex",
        start: iso(first), end: iso(bell - 60_000), bars: 330, present: 323,
        ranges: [{ start: iso(first), end: iso(first + 7 * 60_000), bars: 7, kind: "this_ticker", traded: 0 }],
        missing: { venue_break: 0, market_wide: 0, this_ticker: 7, traded: failure === "trade" ? 1 : 0 },
      }, { headers: common });
    }
    const zone = u.searchParams.get("tz");
    const isStart = zone === (at === winter ? "UTC-09:00" : "UTC-08:00");
    if (!isStart) assert.equal(zone, at === winter ? "UTC+09:30" : "UTC+10:30");
    const timestamp = iso(isStart ? first : bell - 86400000);
    // The opposite endpoints deliberately contain completely different prices.
    const row = { symbol: ticker, symbol_id: MARKET_HISTORY_ETF_IDS[ticker], is_gap: false,
      gap_fill_method: 0, timestamp, trade_count: 30, open: isStart ? 100 : 8, close: isStart ? 15 : 102 };
    const body = [row, { ...row, timestamp: iso(bell), close: 88 }].map(r => JSON.stringify(r)).join("\n");
    return new Response(body, { headers: { ...common, "content-type": "application/x-ndjson",
      "x-session": zone + " 00:00", "x-hours": failure === "hours" ? "regular" : "extended", "x-format": "jsonl",
      "x-row-count": "2", "x-preview-limit": "100", "x-data-through": iso(failure === "future" ? Date.parse(at) + 1000 : bell + 1000) } });
  };
}

test("a broken gap stream reconnects once without combining bodies or repeating healthy requests", async ()=>{
  const original=fixture(winter), calls=new Map<string,number>();
  const rows=await collectPriorPremarketEvidence(undefined,async(input,init)=>{
    const key=String(input),count=(calls.get(key)??0)+1;
    calls.set(key,count);
    if(key.includes("/QQQ/gaps?") && count===1) {
      const headers={"content-type":"application/json","x-bars-charged":"0"};
      return new Response(new ReadableStream<Uint8Array>({
        start(controller){controller.enqueue(new TextEncoder().encode("broken fragment"));},
        pull(controller){controller.error(new TypeError("terminated",{cause:{code:"UND_ERR_SOCKET"}}));},
      }),{headers});
    }
    return original(input,init);
  },fixed);
  assert.equal(rows.filter(r=>r.status==="observed").length,5);
  assert.equal(calls.size,15);
  assert.equal([...calls.values()].reduce((a,b)=>a+b,0),16);
});

test("both US offsets read only the premarket boundaries and disclose a delayed first trade", async () => {
  for (const at of [summer, winter]) {
    const rows = await collectPriorPremarketEvidence(undefined, fixture(at), () => at);
    assert.equal(rows.length, 5);
    for (const row of rows) {
      if (row.status !== "observed") throw Error(row.reason);
      assert.equal(row.changePct, 2);
      assert.equal(row.firstMinute.slice(11, 16), at === winter ? "09:07" : "08:07");
      assert.equal(row.lastMinute.slice(11, 16), at === winter ? "14:29" : "13:29");
      assert.equal(row.activeMinutes, 323);
      assert.equal(Object.hasOwn(row, "open"), false);
    }
  }
});

test("reject regular-only data, witnessed missing trades, future watermarks and expired windows", async () => {
  for (const failure of ["map", "hours", "trade", "future"]) {
    const rows = await collectPriorPremarketEvidence(undefined, fixture(winter, failure), fixed);
    assert.ok(rows.every(r => r.status === "unavailable"), failure);
  }
  let reads = 0;
  const rows = await collectPriorPremarketEvidence(undefined, async () => { reads++; throw Error(); },
    () => "2026-12-14T14:30:00.000Z");
  assert.ok(rows.every(r => r.status === "unavailable" && r.reason === "expired"));
  assert.equal(reads, 0);
});

test("replay owner-only originals without a request and isolate a changed receipt", async () => {
  const root = await mkdtemp(join(tmpdir(), "tdc-prior-premarket-"));
  try {
    const rows = await collectPriorPremarketEvidence(root, fixture(winter), fixed);
    const offline = async () => { throw Error("Cannot refetch"); };
    assert.deepEqual(await collectPriorPremarketEvidence(root, offline, fixed), rows);
    assert.deepEqual(await readEarlyMinuteOffsets(root, "SPY", "2026-12-11", winter),
      Array.from({length:173}, (_, i) => i + 7));
    assert.deepEqual(await readPremarketMinuteOffsets(root, "SPY", "2026-12-11", winter),
      Array.from({length:323}, (_, i) => i + 7));
    await assert.rejects(readEarlyMinuteOffsets(root, "SPY", "2026-12-11", "2026-12-14T14:30:00.000Z"));
    const file = join(root, ".consensus/private-market-history/prior-premarket-observed-v1/SPY-2026-12-11.json");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const damaged = JSON.parse(await readFile(file, "utf8"));
    damaged.originals[0].text += " ";
    await writeFile(file, JSON.stringify(damaged));
    const after = await collectPriorPremarketEvidence(root, offline, fixed);
    assert.deepEqual(await loadPriorPremarketEvidence(root, winter), after);
    assert.equal(after[0].status, "unavailable");
    assert.deepEqual(after.slice(1), rows.slice(1));
    const check = await reviewEarlyDelivery(root, winter);
    assert.equal(check.review, 1);
    assert.equal(check.rows[0].coverage, undefined);
    assert.equal(check.rows[1].coverage?.activeMinutes, 173);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("offline replay never requests, creates or replaces evidence and respects the original cutoff", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-prior-replay-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const http = t.mock.method(globalThis, "fetch", async () => { throw Error("Unexpected request"); });
  const missing = await loadPriorPremarketEvidence(root, winter);
  assert.ok(missing.every(r => r.status === "unavailable" && r.reason === "Missing premarket receipt"));
  await assert.rejects(stat(join(root, ".consensus")), {code: "ENOENT"});
  const captured = await collectPriorPremarketEvidence(root, fixture(winter), fixed);
  const file = join(root, ".consensus/private-market-history/prior-premarket-observed-v1/SPY-2026-12-11.json");
  const before = await stat(file);
  assert.deepEqual(await loadPriorPremarketEvidence(root, winter), captured);
  const early = await loadPriorPremarketEvidence(root, new Date(Date.parse(winter) - 1).toISOString());
  assert.ok(early.every(r => r.status === "unavailable"));
  const expired = await loadPriorPremarketEvidence(root, "2026-12-14T14:30:00.000Z");
  assert.ok(expired.every(r => r.status === "unavailable" && r.reason === "expired"));
  await assert.rejects(loadPriorPremarketEvidence(root, "invalid"), /Invalid premarket/);
  const after = await stat(file);
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(http.mock.callCount(), 0);
});

test("retrospective delivery checks compare interval identity even when both totals agree", () => {
  const c = compareEarlySlots([0, 4, 14, 18, 119, 120, 179], [
    {step:5, offsets:[0, 10, 15, 115, 120, 175]},
    {step:15, offsets:[0, 30, 105, 120, 165]},
  ]);
  assert.deepEqual(c, { activeMinutes:7, quarters:5, lastHour:2,
    differences:[{step:5,absent:0,extra:0}, {step:15,absent:1,extra:1}] });
  for (const times of [[0,0],[179,178],[-1],[180],[5.25]]) assert.throws(() => compareEarlySlots(times,[]));
  assert.throws(() => compareEarlySlots([0],[{step:15,offsets:[5]}]));
  assert.equal(compareEarlySlots([], []).quarters, 0);
});

test("the first eligible later chart only diagnoses delivery and never reconstructs an early reading", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-interval-check-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await collectPriorPremarketEvidence(root, fixture(winter), fixed);
  const path = join(root, ".consensus/private-sentisense");
  await mkdir(path, {mode:0o700});
  const folder = join(path, "intraday-review");
  await mkdir(folder, {mode:0o700});
  const stamp = (num: number) => String(num).padStart(2, "0");
  const bar = (at: number) => ({
    timestamp: Date.parse("2026-12-11T05:00:00Z") + at * 60_000,
    open: 397.05, high: 397.05, low: 397.05, close: 397.05, volume: 1005,
    date: "Fri " + stamp(Math.floor(at / 60)) + ":" + stamp(at % 60),
    session: at < 570 ? "pre" : "regular", adjusted:true,
  });
  const all = [...Array.from({length:12}, (_, i) => bar(240 + i*15)),
    ...Array.from({length:26}, (_,i) => bar(570 + i*15))];
  async function keep(fund:string, at:string, rows: typeof all, corrupt = false) {
    const body = Buffer.from(JSON.stringify(rows));
    await writeFile(join(folder, fund + "-5D-" + at.slice(0,10) + ".json"), JSON.stringify({
      path:"stocks/chart?ticker="+fund+"&timeframe=5D", retrievedAt:at,
      sha256: corrupt ? "a".repeat(64) : createHash("sha256").update(body).digest("hex"),
      base64:body.toString("base64"),
    }), {mode:0o600});
  }
  await keep("SPY", winter, all);
  await keep("QQQ", "2026-12-11T22:00:00.000Z", all.slice(1));
  await keep("QQQ", winter, all);
  await keep("IWM", winter, all, true);
  await keep("DIA", "2026-12-13T10:00:00.000Z", all);
  const r = await reviewEarlyDelivery(root, winter);
  assert.deepEqual([r.verified,r.laterOnly,r.review], [0,1,2]);
  assert.deepEqual(r.rows.map(x=>x.later), ["matched","different","review","waiting","waiting"]);
  assert.ok(r.rows.every(x=>x.capture==="waiting"));
  assert.equal(r.rows[1].coverage?.differences[0].absent,1);
  assert.equal((await reviewEarlyDelivery(root, "2026-12-14T16:30:00.000Z")).cutoff, "2026-12-14T14:29:59.999Z");
  const html = renderEarlyDelivery(r);
  assert.match(html, /Later chart only/);
  assert.match(html, /173 \/ 180/);
  assert.match(html, /Later chart differs/);
  assert.doesNotMatch(html + JSON.stringify(r), /397\.05|1005|sha256|base64|\bvolume\b|ticker=/);
  await assert.rejects(stat(join(path, "morning-tape-v1")), {code:"ENOENT"});
});
