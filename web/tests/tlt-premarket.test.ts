import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { replaceFirstRatePremarket } from "../lib/consensus/firstrate-premarket.ts";
import { collectFreeRegularDaily } from "../lib/consensus/free-regular-daily.ts";
import { MARKET_HISTORY_ETF_IDS } from "../lib/consensus/market-history-boundaries.ts";
import { prepareTltCoreRange,readTltCoreRange } from "../lib/consensus/tlt-core-range.ts";
import { prepareMarketHistoryRanges, loadMarketHistoryRanges, observedMarketHistoryRange,
  reviewedMarketHistoryRangeSources,checkedTltCoreFifth,checkedOpeningHour } from "../lib/consensus/market-history-ranges.ts";
import { importMarketHistoryHours } from "../lib/consensus/market-history-closes.ts";
import { etfHourSource } from "../lib/consensus/market-history-hourly-access.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { loadTltPremarket, prepareTltPremarket, readTltPremarketEvidence } from "../lib/consensus/market-history-premarket.ts";
import { tltPremarketClocks, validateTltPremarket } from "../lib/consensus/tlt-premarket-signal.ts";
import { verifySessionOriginals } from "../lib/consensus/session-signals.ts";
import { missingSignals } from "../lib/consensus/registry.ts";

const friday = "2026-11-27", monday = "2026-11-30T12:45:00.000Z", nextOpen = "2026-11-30T14:30:00.000Z";
const privateDir = ".consensus/private-market-history/tlt-premarket-v1";
const controls = () => ({
  paid: false, late: false, missingFirst: false, witnessedGap: false, reportedLoss: false,
  missingLast: false, badCount: false, differentSplit: false, differentInterior: false, partialHour: false, coreShift:false, requests: [] as string[]
});

function host(options = controls(), day = friday, at = monday) {
  const c = tltPremarketClocks(day), date = new Date(at).toUTCString(), through = new Date(Date.parse(exchangeSession(day)!.closeAt) + 4 * 3_600_000).toISOString();
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(input.toString());
    assert.equal(u.origin, "https://getmarkethistory.com");
    options.requests.push(u.pathname);
    const json = (body: unknown, more: Record<string, string> = {}) => new Response(JSON.stringify(body), {
      status: 200, headers: { "content-type": "application/json", date, ...more }
    });
    if (u.pathname === "/api/v1/stocks/us/TLT") {
      assert.equal(new Headers(init?.headers).has("authorization"), false);
      return json({
        dataset: "stocks/us", ticker: "TLT", contract: { exchange: "NASDAQ", status: "active" },
        freshness: { updated: at },
        bars: { timeframes: [{ timeframe: "1m", feed: "consolidated", venue: "US consolidated tape", last: options.late ? "2026-11-24T20:59:00Z" : through, updated: at }] }
      });
    }
    if (u.pathname.endsWith("/gaps")) {
      assert.equal(u.searchParams.get("timeframe"), "1m");
      assert.equal(u.searchParams.get("hours"), "extended");
      const a = c.first + (options.missingFirst ? 0 : options.missingLast ? 329 : 50) * 60000;
      const start = new Date(a).toISOString(), end = new Date(a + 60000).toISOString();
      return json({
        ticker: "TLT", dataset: "stocks/us", feed: "consolidated", timeframe: "1m", hours: "extended", reliable: true, witness: "iex",
        start: u.searchParams.get("start"), end: u.searchParams.get("end"), bars: 330, present: options.badCount ? 328 : 329,
        missing: { venue_break: 0, market_wide: 0, this_ticker: 1, traded: options.witnessedGap ? 1 : 0 },
        ranges: [{ start, end, bars: 1, kind: "this_ticker", traded: options.witnessedGap ? 1 : 0, ...(options.reportedLoss && {reason:"missing_data"}) }]
      });
    }
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer fixture-key");
    const balance = { "x-bars-remaining": "10000", "x-bars-paid-remaining": options.paid ? "20" : "0" };
    if (u.pathname.endsWith("/fee-rules")) return json({}, balance);
    assert.equal(u.pathname, "/query/v1/bars/stocks/us/TLT/1h");
    const half = u.searchParams.get("tz") === "Asia/Kolkata";
    const prices = Array.from({ length: 12 }, (_, i) => i).filter(i => !options.partialHour || half || i !== 1).map(i => {
      const shift = options.differentSplit && u.searchParams.get("adjust") === "splits" ? 3 : 0;
      // The 09:00-09:59 bar contains a deliberately dissimilar regular-session print and must be excluded.
      const shiftInterior = options.differentInterior && !half && i === 2 && u.searchParams.get("adjust") === "raw" ? 0.1 : 0;
      const coreShift=options.coreShift && i===7 && !half && u.searchParams.get("adjust")==="splits" ? 0.05 : 0;
      const price = coreShift + (half && i === 4 ? 100.455 : !half && i === 5 ? 900 : 100) + shift + shiftInterior;
      return {
        symbol: "TLT", symbol_id: 11418, timestamp: new Date(c.first + (i + (half ? 0.5 : 0)) * 3600000).toISOString(),
        open: price, high: price + 1, low: price - 1, close: price, volume: 20, trade_count: 3, vwap: price, is_gap: false, gap_fill_method: 0
      };
    });
    return new Response(prices.map(x => JSON.stringify(x)).join("\n"), {
      status: 200, headers: {
        ...balance, date, ...(u.searchParams.has("hours") && {"x-hours": u.searchParams.get("hours")!}),
        "content-type": "application/x-ndjson", "x-feed": "consolidated", "x-row-count": String(prices.length),
        "x-data-through": through, "x-bars-charged": "100", "x-session": half ? "Asia/Kolkata 00:00" : "exchange America/New_York 00:00"
      }
    });
  };
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "tlt-premarket-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const options = (f: typeof fetch, at = monday) => ({ live: true, environmentKey: "fixture-key", fetcher: f, clock: () => at });

test("a short Friday can supply verified prior premarket on Monday, with no regular-hour prices and immutable replay", async t => {
  const root = await fixture(t), c = controls();
  assert.equal((await prepareTltPremarket(root, options(host(c)))).status, "available");
  assert.equal(c.requests.filter(k => k.startsWith("/query/v1/bars")).length, 4);
  const sealed = await loadTltPremarket(root, monday); assert.ok(sealed);
  assert.deepEqual(sealed.metrics.map(m => m.value), [0.5, 329]); assert.deepEqual(sealed.directionalInstruments, []);
  assert.equal(sealed.scores.weekly, null); assert.equal(sealed.status, "available"); validateTltPremarket(sealed, monday);
  assert.deepEqual((await prepareTltPremarket(root, options(async () => { throw Error("unexpected repeat request"); }))).status, "cached");
  assert.equal(await loadTltPremarket(root, "2026-11-30T12:44:59.000Z"), null);
  assert.equal((await loadTltPremarket(root, nextOpen))?.status, "stale");
  const merged = replaceFirstRatePremarket(missingSignals(monday), [sealed], monday);
  assert.ok(!merged.find(x => x.id === "previous-premarket-bars")!.instruments.includes("TLT"));
  assert.ok(merged.find(x => x.id === "premarket-bars")!.instruments.includes("TLT"));
  assert.equal(merged.filter(x => x.id === sealed.id).length, 1);
  assert.throws(() => validateTltPremarket({ ...sealed, metrics: [...sealed.metrics, { label: "raw", value: 1, date: friday, unit: "USD" }] }, monday));
  const files = await readdir(join(root, privateDir, "objects")); const path = join(root, privateDir, "objects", files[0]);
  const native = JSON.parse(await readFile(path, "utf8")); native.text += " "; native.sha256 = createHash("sha256").update(native.text).digest("hex");
  await writeFile(path, JSON.stringify(native), { mode: 0o600 }); await assert.rejects(loadTltPremarket(root, monday), /changed/);
});

test("adjacent weekdays make zero network requests and a late discovery cannot backdate Friday", async t => {
  const root = await fixture(t), offline: typeof fetch = async () => { throw Error("network should be idle"); };
  assert.equal((await prepareTltPremarket(root, options(offline, "2026-11-24T12:48:00.000Z"))).status, "source_delay");
  assert.equal((await prepareTltPremarket(root, options(offline, nextOpen))).status, "expired");
  assert.equal((await prepareTltPremarket(root, { ...options(offline), live: false })).status, "skipped_public_only");
  assert.equal(tltPremarketClocks("2026-10-30").expires, "2026-11-02T14:30:00.000Z");
  assert.equal(tltPremarketClocks("2026-11-25").expires, "2026-11-27T14:30:00.000Z");
  const c = controls(); c.late = true; await assert.rejects(prepareTltPremarket(root, options(host(c))), /not yet delivered/);
  assert.equal(c.requests.length, 1); assert.equal(await loadTltPremarket(root, monday), null);
});

test("a missing boundary minute, recorded source gap, inconsistent total or price basis suppresses only TLT", async t => {
  for (const key of ["missingFirst", "missingLast", "witnessedGap", "reportedLoss", "badCount", "differentSplit", "differentInterior", "partialHour", "paid"] as const) {
    const root = await fixture(t), c = controls(); c[key] = true;
    await assert.rejects(prepareTltPremarket(root, options(host(c))));
    assert.equal(await loadTltPremarket(root, monday), null);
    if (key === "paid") assert.equal(c.requests.some(k => k.startsWith("/query/v1/bars")), false);
    if (key === "differentSplit") {
      c[key] = false; assert.equal((await prepareTltPremarket(root, options(host(c)))).status, "available");
    }
  }
});

test("a capture that crosses the next opening expires without an approval", async t => {
  const root = await fixture(t); let at = monday;
  const underlying = host();
  const fetcher: typeof fetch = async (u, o) => { const r = await underlying(u, o); if (String(u).includes("adjust=splits") && String(u).includes("tz=exchange")) at = nextOpen; return r; };
  assert.equal((await prepareTltPremarket(root, { ...options(fetcher), clock: () => at })).status, "expired");
  assert.equal(await loadTltPremarket(root, nextOpen), null);
});

test("ordinary Friday reuses the four range originals with only two unmetered discovery calls", async t => {
  const root = await fixture(t), day = "2026-11-20", at = "2026-11-23T12:44:00.000Z", c = controls(), source = host(c, day, at);
  for (const grid of ["Asia/Kolkata", "exchange"] as const)
    for (const basis of ["raw", "splits"] as const) {
      const url = etfHourSource("TLT", day, day, grid, basis), r = await source(url, { headers: { authorization: "Bearer fixture-key" } });
      const text = await r.text(), delivery = {
        source: url, status: 200, headers: Object.fromEntries(r.headers), text,
        sha256: createHash("sha256").update(text).digest("hex")
      };
      await durableJSON(join(root, ".consensus/private-market-history/regular-session-ranges-v1/legs",
        "TLT-" + day + "-" + day + "-" + basis + "-" + (grid === "exchange" ? "close" : "open") + ".json"), delivery, true);
    }
  await prepareMarketHistoryRanges(root, { live: false, clock: () => at });
  c.requests.length = 0;
  const prepared = await prepareTltPremarket(root, { ...options(source, at), environmentKey: "" });
  assert.equal(prepared.status, "available");
  assert.deepEqual(c.requests, ["/api/v1/stocks/us/TLT", "/api/v1/stocks/us/TLT/gaps"]);
  assert.equal((await loadTltPremarket(root, at))?.metrics[0]?.value, 0.5);
});

test("competing reviews share no price requests and an insufficient allowance sends none", async t => {
  const root = await fixture(t);
  let unblock!: () => void, enter!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const wait = new Promise<void>(resolve => { unblock = resolve; });
  const c = controls(), source = host(c);
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url).includes("/gaps?")) { enter(); await wait; }
    return source(url, init);
  };
  const run = prepareTltPremarket(root, options(fetcher));
  await entered;
  try {
    await assert.rejects(prepareTltPremarket(root, options(fetcher)), /lock|another/i);
  } finally { unblock(); }
  assert.equal((await run).status, "available");
  assert.equal(c.requests.filter(k => k.startsWith("/query/v1/bars")).length, 4);

  const empty = await fixture(t), small = controls(), ordinary = host(small);
  const limited: typeof fetch = async (url, init) => {
    const res = await ordinary(url, init);
    if (String(url).includes("/fee-rules")) res.headers.set("x-bars-remaining", "399");
    return res;
  };
  await assert.rejects(prepareTltPremarket(empty, options(limited)), /insufficient/i);
  assert.equal(small.requests.some(k => k.startsWith("/query/v1/bars")), false);
});

test("the premarket requests all four extended grids and cannot inject them into ordinary price controls", async t => {
  const root = await fixture(t), source = host();
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const u = new URL(String(url));
    const response = await source(url,init);
    if (u.pathname.endsWith("/1h")) {
      assert.equal(u.searchParams.get("hours"),"extended");
      calls.push(u.searchParams.get("tz") + "/" + u.searchParams.get("adjust"));
    }
    return response;
  };
  assert.equal((await prepareTltPremarket(root,options(fetcher))).status,"available");
  assert.deepEqual(calls,["Asia/Kolkata/raw","exchange/raw","Asia/Kolkata/splits","exchange/splits"]);
  const folder = join(root,privateDir,"objects");
  for (const name of await readdir(folder)) {
    const d = JSON.parse(await readFile(join(folder,name),"utf8"));
    const q = new URL(d.source).searchParams;
    const grid = q.get("tz") === "exchange" ? "exchange" : "Asia/Kolkata";
    const basis = q.get("adjust") === "raw" ? "raw" : "splits";
    assert.equal(d.headers["x-hours"],"extended");
    assert.throws(() => importMarketHistoryHours(d,"TLT",monday,grid,basis));
    d.headers["x-hours"] = "regular";
    assert.throws(() => importMarketHistoryHours(d,"TLT",monday,grid,basis,"extended"));
  }
  assert.throws(() => etfHourSource("QQQ",friday,friday,"exchange","raw","extended"));
  assert.throws(() => etfHourSource("TLT","2026-11-25",friday,"exchange","raw","extended"));
});

test("regular-only gap data or hourly data cannot be accepted as premarket", async t => {
  for (const stage of ["gaps","1h"]) {
    const root = await fixture(t), ordinary = host();
    const fetcher: typeof fetch = async (input, init) => {
      const res = await ordinary(input,init);
      if (!new URL(String(input)).pathname.endsWith("/"+stage)) return res;
      if (stage === "gaps") return new Response(JSON.stringify({ ...await res.json(), hours:"regular" }),{headers:res.headers});
      res.headers.set("x-hours","regular");
      return res;
    };
    await assert.rejects(prepareTltPremarket(root,options(fetcher)));
    assert.equal(await loadTltPremarket(root,monday),null);
  }
});

test("the revised delivery schedule admits an ordinary weekday only after a witnessed next-day tape", async t => {
  const day = "2026-12-14", at = "2026-12-15T12:45:00.000Z";
  const root = await fixture(t), c = controls(), source = host(c, day, at);
  const clock = tltPremarketClocks(day);
  assert.equal(clock.earliest, "2026-12-15T01:20:00.000Z");
  assert.equal(tltPremarketClocks("2027-03-15").earliest, "2027-03-16T01:20:00.000Z");
  assert.equal(tltPremarketClocks("2026-12-10").earliest, "2026-12-13T01:00:00.000Z");
  assert.equal((await prepareTltPremarket(root, options(source, "2026-12-15T01:19:59.999Z"))).status, "source_delay");
  assert.equal(c.requests.length, 0);
  assert.equal((await prepareTltPremarket(root, options(source, at))).status, "available");
  const receipt = JSON.parse(await readFile(join(root, privateDir, day + ".json"), "utf8"));
  assert.equal(receipt.review.method, "tlt-prior-premarket-raw-splits-v2");
  const sample = (await loadTltPremarket(root, at))!;
  validateTltPremarket(sample, at);
  await verifySessionOriginals(root,[sample],at);
  await assert.rejects(verifySessionOriginals(root,[{ ...sample, source:{ ...sample.source, sha256:"f".repeat(64) } }],at),
    /private originals/);
  assert.equal(sample.source.observedAt, "2026-12-14T14:29:59.999Z");
  assert.equal(sample.source.url, "https://getmarkethistory.com/docs/coverage/");
  assert.equal(sample.source.approvedAt, at);
  assert.ok(Object.values(sample.scores).every(v => v === null));
  assert.equal((await loadTltPremarket(root, clock.expires))?.status,"stale");
  assert.throws(() => validateTltPremarket({ ...sample, source: { ...sample.source, vintageAt:"2026-12-15T01:19:59.999Z" } }, at));
  assert.equal((await prepareTltPremarket(root, options(source, at))).status, "cached");
  assert.equal(c.requests.length, 7);
});

test("the clock alone never releases a partial tape, an old coverage map or bars predating the source vintage", async t => {
  const day = "2026-12-11", at = "2026-12-12T10:00:00.000Z";
  for (const fault of ["vintage", "partial", "stale-map", "stale-bars"]) {
    const root = await fixture(t), c = controls(), upstream = host(c, day, at);
    const fetcher: typeof fetch = async (u, init) => {
      const response = await upstream(u, init);
      const route = new URL(String(u)).pathname;
      if (route === "/api/v1/stocks/us/TLT") {
        const body = await response.json();
        if (fault === "vintage") body.freshness.updated = "2026-12-12T08:38:14Z";
        if (fault === "partial") body.bars.timeframes[0].last = "2026-12-11T14:30:00Z";
        return Response.json(body, {headers: response.headers});
      }
      if ((route.endsWith("/gaps") && fault === "stale-map") ||
          (route.endsWith("/1h") && fault === "stale-bars"))
        response.headers.set("date", new Date(Date.parse(at)-3_600_000).toUTCString());
      return response;
    };
    await assert.rejects(prepareTltPremarket(root, options(fetcher, at)), /not yet delivered|predates|must follow/);
    if (fault !== "stale-bars") assert.equal(c.requests.some(path => path.includes("/query/")), false);
    assert.equal(await loadTltPremarket(root,at), null);
  }
});

async function coreFixture(t: TestContext, shift=false, high=101) {
  const day="2026-12-11", at="2026-12-13T05:00:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const root=await fixture(t), c=controls();
  c.coreShift=shift;
  await prepareTltPremarket(root,options(host(c,day,at),at));
  await collectFreeRegularDaily(root,async input=>{
    const symbol=new URL(String(input)).pathname.split("/").at(-2)!;
    const symbol_id=MARKET_HISTORY_ETF_IDS[symbol as keyof typeof MARKET_HISTORY_ETF_IDS];
    const row={symbol,symbol_id,timestamp:day+"T05:00:00Z",open:100,high,low:99,close:100,vwap:100,
      volume:1000,trade_count:80,is_gap:false,gap_fill_method:0};
    return new Response(JSON.stringify(row)+"\n",{headers:{
      "content-type":"application/x-ndjson",date:new Date(at).toUTCString(),
      "x-session":"exchange America/New_York 00:00","x-hours":"regular","x-feed":"consolidated",
      "x-format":"jsonl","x-row-count":"1","x-preview-limit":"100","x-data-through":day+"T23:59:59Z"
    }});
  });
  return {root,day,at,c};
}

test("TLT uses only fully contained intervals and an identical daily OHLC, with no additional request or price control",async t=>{
  const {root,day,at,c}=await coreFixture(t);
  const requests=c.requests.length;
  assert.equal((await prepareTltCoreRange(root)).status,"verified");
  const observation=await observedMarketHistoryRange(root,"TLT",day,at);
  assert.equal(observation?.closeFifth,3);
  assert.equal(observation?.verifiedAt,at);
  assert.deepEqual((await loadMarketHistoryRanges(root,at))?.rows,[observation]);
  assert.equal(await readTltCoreRange(root,day,"2026-12-13T04:59:59.999Z"),null);
  assert.equal(await reviewedMarketHistoryRangeSources(root,"TLT",day,at),null);
  assert.equal((await prepareTltCoreRange(root)).status,"cached");
  assert.equal(c.requests.length,requests);
  const original=(await readTltPremarketEvidence(root,at))!.originals;
  const daily={session:day,open:100,close:100,low:99,high:101};
  assert.deepEqual(checkedOpeningHour("TLT",day,original,at,daily,true),{open:100,high:101,low:99,close:100});
  assert.throws(()=>checkedOpeningHour("TLT",day,original,at,{...daily,close:100.1},true));
  assert.throws(()=>checkedOpeningHour("TLT",day,original,at,daily,false));
  assert.throws(()=>checkedOpeningHour("SPY",day,original,at,daily,true));
  assert.throws(()=>checkedOpeningHour("TLT",day,original.toReversed(),at,daily,true));
  assert.throws(()=>checkedTltCoreFifth(day,original.slice(1),at,daily));
  assert.throws(()=>checkedTltCoreFifth(friday,original,at,{...daily,session:friday}));
  for(const k of ["open","high","low","close"] as const)
    assert.throws(()=>checkedTltCoreFifth(day,original,at,{...daily,[k]:daily[k]+0.05}));
  const file=join(root,".consensus/private-market-history/free-regular-daily-v1",day+".json");
  await writeFile(file,"{}");
  await assert.rejects(readTltCoreRange(root,day,at));
  assert.equal(await loadMarketHistoryRanges(root,at),undefined);
});
test("a split change inside the regular day invalidates the range even when the premarket remains valid",async t=>{
  const {root,day,at}=await coreFixture(t,true);
  await assert.rejects(prepareTltCoreRange(root),/range disagrees|share bases differ/);
  assert.equal(await readTltCoreRange(root,day,at),null);
  assert.equal((await loadTltPremarket(root,at))?.status,"available");
});
test("the separate daily source must independently reproduce the core high",async t=>{
  const {root,day,at}=await coreFixture(t,false,102);
  await assert.rejects(prepareTltCoreRange(root),/range disagrees/);
  assert.equal(await readTltCoreRange(root,day,at),null);
});
