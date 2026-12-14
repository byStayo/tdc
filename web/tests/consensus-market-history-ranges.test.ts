import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { ETF_CASH_SOURCES } from "../lib/consensus/corporate-adjustment.ts";
import { prepareTltBoundaryQualification } from "../lib/consensus/market-history-boundary-preparation.ts";
import { defaultEvaluationPrices } from "../lib/consensus/marketparquet-settlement.ts";
import { preparePendingTltInputs, TLT_PENDING_INPUTS } from "../lib/consensus/tlt-pending-boundaries.ts";
import { readTltObservationIssuer } from "../lib/consensus/tlt-observation-issuer.ts";
import { observationDigest } from "../lib/consensus/history.ts";
import { MARKET_HISTORY_ETF_IDS } from "../lib/consensus/market-history-boundaries.ts";
import type {
  DeliveredMarketHistoryHours,
  MarketHistoryAdjustment,
  MarketHistoryGrid,
  MarketHistoryHour,
} from "../lib/consensus/market-history-closes.ts";
import { etfHourSource } from "../lib/consensus/market-history-hourly-access.ts";
import {
  closeFifth,
  loadMarketHistoryRanges,
  prepareMarketHistoryRanges,
  reviewedMarketHistoryRangeSources,
} from "../lib/consensus/market-history-ranges.ts";
import {
  RANGE_FUNDS,
  type RangeFund,
  validateSessionRanges,
  visibleSessionRanges,
} from "../lib/consensus/regular-session-range.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const clock = () => "2026-11-24T13:00:00.000Z";
const path = ".consensus/private-market-history",
  privateRange = path + "/regular-session-ranges-v1";
const grids = ["Asia/Kolkata", "exchange"] as const,
  bases = ["raw", "splits"] as const;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
async function temp(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "regular-range-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function store(file: string, value: unknown) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify(value), { mode: 0o600 });
}
type Change = {
  capturedAt?: string;
  skipInterior?: string;
  different?: boolean;
  flat?: boolean;
  throughClock?: string;
  wrongSecurity?: boolean;
  paid?: boolean;
};
function delivery(
  fund: RangeFund,
  from: string,
  through: string,
  grid: MarketHistoryGrid,
  basis: MarketHistoryAdjustment,
  opts: Change = {},
): DeliveredMarketHistoryHours {
  const all: MarketHistoryHour[] = [];
  const hr = 3_600_000;
  for (const day of exchangeSessions(from, through)) {
    const session = exchangeSession(day)!,
      start = Date.parse(session.openAt),
      end = Date.parse(session.closeAt);
    if (end - start !== 6.5 * hr) continue;
    function bar(at: number, hi: number, lo: number, c: number) {
      if (opts.flat) {
        hi = 100;
        lo = 100;
        c = 100;
      }
      const adjusted = opts.different && basis === "splits" ? 1.1 : 1;
      all.push({
        symbol: fund,
        symbol_id: opts.wrongSecurity ? 45 : MARKET_HISTORY_ETF_IDS[fund],
        timestamp: new Date(at).toISOString(),
        open: c * adjusted,
        high: hi * adjusted,
        low: lo * adjusted,
        close: c * adjusted,
        volume: 10,
        trade_count: 2,
        vwap: c * adjusted,
        is_gap: false,
        gap_fill_method: 0,
      });
    }
    if (grid === "Asia/Kolkata") {
      bar(start - hr, 999, 1, 888);
      bar(start, 107, 99, 104);
      bar(start + hr, 108, 100, 105);
    } else {
      bar(start - hr / 2, 987, 3, 900);
      for (let j = 6; j >= 1; j--) {
        if (j === 3 && opts.skipInterior === day) continue;
        bar(end - hr * j, j === 3 ? 109 : 106, 100, 105);
      }
      bar(end, 999, 1, 888);
    }
  }
  const text = all.map((r) => JSON.stringify(r)).join("\n") + "\n",
    last = opts.throughClock ?? through + "T23:59:59.000Z";
  return {
    source: etfHourSource(fund, from, through, grid, basis),
    status: 200,
    sha256: sha(text),
    text,
    headers: {
      "content-type": "application/x-ndjson",
      date: new Date(opts.capturedAt ?? clock()).toUTCString(),
      "x-session": grid === "exchange" ? "exchange America/New_York 00:00" : "Asia/Kolkata 00:00",
      "x-row-count": String(all.length),
      "x-feed": "consolidated",
      "x-data-through": last,
      "x-bars-charged": String(100 * Math.ceil(all.length / 100)),
      "x-bars-remaining": "80000",
      "x-bars-paid-remaining": opts.paid ? "100" : "0",
    },
  };
}
async function cached(
  root: string,
  fund: RangeFund,
  from: string,
  end: string,
  opts: Change = {},
  basisFilter?: MarketHistoryAdjustment,
  gridFilter?: MarketHistoryGrid,
) {
  for (const basis of basisFilter ? [basisFilter] : bases)
    for (const grid of gridFilter ? [gridFilter] : grids) {
      const n = [fund, from, end, basis, grid === "exchange" ? "close" : "open"].join("-") + ".json";
      await store(join(root, path, "firstrate-controls", n), delivery(fund, from, end, grid, basis, opts));
    }
}
const noNet: typeof fetch = async () => {
  throw Error("unexpected network call");
};
test("cached original grids yield independently dated coarse ranges, preserve privacy and expire after five days", async (t) => {
  const root = await temp(t);
  await cached(root, "SPY", "2026-11-16", "2026-11-23", {}, "raw");
  await cached(root, "SPY", "2026-11-20", "2026-11-23", {}, "splits");
  await cached(root, "TLT", "2026-11-17", "2026-11-20");
  await cached(root, "QQQ", "2026-11-20", "2026-11-23", { skipInterior: "2026-11-23" });
  await cached(root, "IWM", "2026-11-20", "2026-11-23", { different: true });
  await cached(root, "DIA", "2026-11-20", "2026-11-23", { flat: true });
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    throw Error("public-only tried authenticated or public network");
  };
  const update = await prepareMarketHistoryRanges(root, { live: false, fetcher, clock });
  assert.equal(calls, 0);
  assert.equal(update.mode, "cached-only");
  const rows = await loadMarketHistoryRanges(root, clock());
  assert.ok(rows);
  assert.deepEqual(
    rows.rows.map((x) => [x.fund, x.session, x.closeFifth]),
    [
      ["SPY", "2026-11-23", 4],
      ["QQQ", "2026-11-20", 4],
      ["TLT", "2026-11-20", 4],
    ],
  );
  validateSessionRanges(rows, clock());
  const leaked = { ...rows, rows: [{ ...rows.rows[0], rawClose: 105 }] };
  assert.throws(() => validateSessionRanges(leaked, clock()));
  assert.deepEqual(visibleSessionRanges(rows, "SPY", "weekly", clock()), []);
  assert.deepEqual(visibleSessionRanges(undefined, "TLT", "daily", clock()), []);
  assert.equal(visibleSessionRanges(rows, "TLT", "daily", "2026-11-25T21:00:00.001Z").length, 0);
  assert.equal(visibleSessionRanges(rows, "SPY", "daily", "2026-11-25T21:00:01.000Z").length, 1);
  for (const r of rows.rows)
    assert.deepEqual(Object.keys(r).sort(), [
      "closeFifth",
      "fund",
      "observedAt",
      "receiptSha256",
      "session",
      "verifiedAt",
    ]);
  const template = {
    engineVersion: "v",
    signals: [],
    catalysts: [],
    regularSessionRanges: rows,
  } as unknown as Snapshot;
  assert.equal(
    observationDigest(template),
    observationDigest({
      ...template,
      regularSessionRanges: {
        ...rows,
        rows: rows.rows.map((r) => ({ ...r, receiptSha256: "a".repeat(64) })),
      },
    }),
  );
  assert.notEqual(
    observationDigest(template),
    observationDigest({ ...template, regularSessionRanges: undefined }),
  );
  const retry = await prepareMarketHistoryRanges(root, { live: false, fetcher, clock });
  assert.deepEqual(retry.rows, update.rows);
  const r = JSON.parse(await readFile(join(root, privateRange, "reviews/QQQ/2026-11-20.json"), "utf8"));
  const native = join(root, privateRange, "objects", r.native[0] + ".json");
  const bad = JSON.parse(await readFile(native, "utf8"));
  bad.sha256 = "0".repeat(64);
  await writeFile(native, JSON.stringify(bad));
  assert.deepEqual(
    (await loadMarketHistoryRanges(root, clock()))?.rows.map((r) => r.fund),
    ["SPY", "TLT"],
  );
});
test("requires corresponding ranges on both clocks, a regular full session, correct independent source identity and free account", async (t) => {
  const root = await temp(t);
  await cached(root, "SPY", "2026-11-16", "2026-11-23", {}, "raw", "Asia/Kolkata");
  await cached(root, "SPY", "2026-11-17", "2026-11-23", {}, "raw", "exchange");
  await cached(root, "SPY", "2026-11-17", "2026-11-23", {}, "splits");
  await cached(root, "TLT", "2026-11-23", "2026-11-23", { wrongSecurity: true });
  await cached(root, "DIA", "2026-11-23", "2026-11-23", { paid: true });
  assert.deepEqual((await prepareMarketHistoryRanges(root, { live: false, clock, fetcher: noNet })).rows, []);
  const shortDay = "2026-11-27";
  const fake = {
    method: "regular-session-close-fifth-v1",
    url: "https://getmarkethistory.com/docs/guides/historical-stock-market-data/",
    attribution:
      "Market History consolidated US equities. Regular-session calculation by The Daily Consensus.",
    rows: [
      {
        fund: "SPY",
        session: shortDay,
        observedAt: exchangeSession(shortDay)!.closeAt,
        verifiedAt: shortDay + "T19:00:00.000Z",
        closeFifth: 2,
        receiptSha256: "e".repeat(64),
      },
    ],
  } as const;
  assert.throws(() => validateSessionRanges({ ...fake, rows: [...fake.rows] }, shortDay + "T23:00:00.000Z"));
  assert.equal(closeFifth(1.5, 1, 1.1), 2);
  assert.equal(closeFifth(1.5, 1, 1.5), 5);
  assert.equal(closeFifth(1.5, 1, 1), 1);
  assert.throws(() => closeFifth(1, 1, 1));
});
function provider(opts: { paid?: boolean; missing?: RangeFund; capturedAt?: string; through?: string } = {}) {
  const publicCalls: string[] = [],
    signed: string[] = [],
    fees: string[] = [];
  const fetcher: typeof fetch = async (resource, init) => {
    const url = new URL(String(resource)),
      fund = url.pathname.split("/")[6] as RangeFund;
    if (url.pathname.startsWith("/api/v1/stocks/us/")) {
      const s = url.pathname.split("/").at(-1)!;
      publicCalls.push(s);
      assert.equal(new Headers(init?.headers).has("authorization"), false);
      return Response.json({
        dataset: "stocks/us",
        ticker: s,
        contract: { exchange: s === "QQQ" || s === "TLT" ? "NASDAQ" : "ARCA", status: "active" },
        bars: {
          timeframes: [
            {
              timeframe: "1m",
              feed: "consolidated",
              venue: "US consolidated tape",
              last: (opts.through ?? (s === "TLT" ? "2026-11-20" : "2026-11-23")) + "T23:59:59Z",
              updated: opts.capturedAt ?? "2026-11-24T07:00:00Z",
            },
          ],
        },
      });
    }
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer fixture");
    if (url.pathname === "/query/v1/fee-rules") {
      fees.push(url.href);
      return new Response("", {
        headers: { "x-bars-remaining": "80000", "x-bars-paid-remaining": opts.paid ? "100" : "0" },
      });
    }
    signed.push(url.href);
    if (opts.missing === fund && url.searchParams.get("tz") === "exchange")
      return new Response("unavailable", { status: 503 });
    const p = url.searchParams,
      actual = delivery(
        fund,
        p.get("start")!,
        p.get("end")!,
        p.get("tz")! as MarketHistoryGrid,
        p.get("adjust")! as MarketHistoryAdjustment,
        { capturedAt: opts.capturedAt },
      );
    if (p.has("hours")) actual.headers["x-hours"] = p.get("hours")!;
    return new Response(actual.text, { headers: actual.headers });
  };
  return { fetcher, publicCalls, signed, fees };
}
test("local replay and public catalogues cannot consume the single authenticated request clock",async t=>{
  const root = await temp(t), p=provider();
  const original=AbortSignal.timeout.bind(AbortSignal);
  let budgets=0, beforePreflight=false;
  t.mock.method(AbortSignal,"timeout",(ms:number)=>{
    if (ms===102_000) ++budgets;
    return original(ms);
  });
  const fetcher: typeof fetch=async (url,init)=>{
    if (String(url).includes("/api/v1/stocks/us/") && budgets!==0) beforePreflight=true;
    return p.fetcher(url,init);
  };
  const run = await prepareMarketHistoryRanges(root,{live:true,environmentKey:"fixture",fetcher,clock});
  assert.equal(beforePreflight,false);
  assert.equal(budgets,1);
  assert.equal(p.publicCalls.length,5);
  assert.equal(p.fees.length,1);
  assert.equal(run.rows.length,5);
  const stop=new AbortController();
  stop.abort();
  await prepareMarketHistoryRanges(root,{live:true,environmentKey:"fixture",fetcher,clock,signal:stop.signal});
  assert.equal(p.publicCalls.length,5);
  assert.equal(p.fees.length,1);
});

test("weekday fetch is bounded, reuses each native leg, observes individual watermark, and refuses paid balance before charge", async (t) => {
  const root = await temp(t),
    bad = provider({ paid: true });
  let update = await prepareMarketHistoryRanges(root, {
    live: true,
    environmentKey: "fixture",
    clock,
    fetcher: bad.fetcher,
  });
  assert.equal(update.rows.length, 0);
  assert.equal(bad.signed.length, 0);
  assert.equal(bad.fees.length, 1);
  const p = provider(),
    opt = { live: true, environmentKey: "fixture", clock, fetcher: p.fetcher };
  update = await prepareMarketHistoryRanges(root, opt);
  assert.equal(p.publicCalls.length, 5);
  assert.equal(p.signed.length, 20);
  assert.equal(p.fees.length, 1);
  assert.equal(update.rows.length, 5);
  assert.equal(update.rows.find((r) => r.fund === "TLT")?.session, "2026-11-20");
  assert(update.rows.filter((r) => r.fund !== "TLT").every((r) => r.session === "2026-11-23"));
  for (const n of p.signed) {
    const q = new URL(n).searchParams;
    assert((Date.parse(q.get("end")!) - Date.parse(q.get("start")!)) / 86400000 <= 3);
  }
  await prepareMarketHistoryRanges(root, opt);
  assert.equal(p.signed.length, 20);
  assert.equal(p.fees.length, 1);
  assert.equal((await readdir(join(root, privateRange, "requests/2026-11-24"))).length, 20);
});
test("two concurrent preparations and an ambiguous failed range request cannot duplicate applied charges or suppress another fund", async (t) => {
  const root = await temp(t),
    p = provider({ missing: "QQQ" }),
    opt = { live: true, environmentKey: "fixture", clock, fetcher: p.fetcher };
  const attempts = await Promise.allSettled([
    prepareMarketHistoryRanges(root, opt),
    prepareMarketHistoryRanges(root, opt),
  ]);
  assert(attempts.some((a) => a.status === "fulfilled"));
  const before = [...p.signed];
  assert.equal(new Set(before).size, before.length);
  const result = await prepareMarketHistoryRanges(root, opt);
  assert.deepEqual(p.signed, before);
  assert.equal(result.rows.length, 4);
  assert(!result.rows.some((r) => r.fund === "QQQ"));
});

const morning = (day: string) => day + "T13:00:00.000Z";
async function livePass(root: string, capturedAt: string, through?: string, limit?: number) {
  const p = provider({ capturedAt, through });
  const stop = new AbortController();
  const attempts: URL[] = [];
  let afterAbort = 0;
  const fetcher: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (stop.signal.aborted) afterAbort++;
    if (url.pathname.startsWith("/query/v1/bars/")) {
      attempts.push(url);
      if (limit !== undefined && attempts.length > limit) {
        stop.abort();
        return Promise.resolve(new Response(null, { status: 429 }));
      }
    }
    return p.fetcher(input, init);
  };
  const update = await prepareMarketHistoryRanges(root, {
    live: true, environmentKey: "fixture", clock: () => capturedAt, fetcher, signal: stop.signal,
  });
  assert.equal(afterAbort, 0);
  if (limit !== undefined) {
    assert.equal(attempts.length, limit + 1);
    assert.equal(new Set(p.signed).size, limit);
  }
  return { update, attempts };
}

test("a bounded live pass gives a fund without verified ranges a turn before already covered funds", async (t) => {
  const root = await temp(t);
  const previous = "2026-11-19";
  for (const fund of ["SPY", "QQQ", "IWM", "DIA"] as const) {
    await cached(root, fund, previous, previous);
  }
  await prepareMarketHistoryRanges(root, { live: false, fetcher: noNet, clock });

  const { update, attempts } = await livePass(root, clock(), undefined, 10);
  assert.equal(update.rows.find((r) => r.fund === "TLT")?.session, "2026-11-20");
  assert(attempts.slice(0, 4).every((url) => url.pathname.endsWith("/TLT/1h")));
  assert.equal(update.rows.length, 5);
});

const monday = "2026-11-23";
test("three shortened collection windows preserve Friday and Monday TLT originals as delivery advances", async t => {
  const root = await temp(t), previous = "2026-11-19", friday = "2026-11-20";
  const tuesday = "2026-11-24", wednesday = "2026-11-25", thursday = "2026-11-26";
  for (const fund of RANGE_FUNDS) await cached(root, fund, previous, previous, { capturedAt: morning(friday) });
  const seed = await prepareMarketHistoryRanges(root, { live: false, fetcher: noNet, clock: () => morning(friday) });
  assert.equal(seed.rows.length, RANGE_FUNDS.length);
  await livePass(root, morning(monday), friday, 10);
  await livePass(root, morning(tuesday), monday, 10);
  await livePass(root, morning(wednesday), tuesday, 10);
  // Allow Tuesday to catch up on Thursday. Friday and Monday must already be readable as of Wednesday.
  await livePass(root, morning(thursday), wednesday);

  const receipts = new Set<string>();
  async function checkReview(session: string, asOf: string) {
    const saved = await reviewedMarketHistoryRangeSources(root, "TLT", session, morning(asOf));
    assert.ok(saved, "Missing TLT originals for " + session);
    assert.equal(saved.row.observedAt, exchangeSession(session)!.closeAt);
    receipts.add(saved.row.receiptSha256);
  }
  await checkReview(friday, wednesday);
  await checkReview(monday, wednesday);
  await checkReview(tuesday, thursday);
  assert.equal(receipts.size, 3);
  assert.deepEqual(await defaultEvaluationPrices(root, morning(thursday)), []);
});

test("two equally uncovered funds split five first turns 3–2", async t => {
  const root = await temp(t), days = exchangeSessions("2026-12-04", "2026-12-11");
  const turns = { SPY: 0, QQQ: 0 };
  for (let i = 1; i < days.length; i++) {
    const through = days[i - 1], capturedAt = morning(days[i]);
    for (const fund of ["IWM", "DIA", "TLT"] as const) await cached(root, fund, through, through, { capturedAt });
    await prepareMarketHistoryRanges(root, { live: false, fetcher: noNet, clock: () => capturedAt });
    const { attempts } = await livePass(root, capturedAt, through, 1);
    const first = attempts[0].pathname.split("/").at(-2);
    assert.ok(first === "SPY" || first === "QQQ");
    turns[first]++;
  }
  assert.deepEqual(Object.values(turns).sort(), [2, 3]);
});

test("older reviews go first and a retained TLT review preserves the new split request failure", async t => {
  const root = await temp(t), capturedAt = morning("2026-12-11");
  for (const fund of RANGE_FUNDS) {
    const session = fund === "DIA" ? "2026-12-07" : fund === "TLT" ? "2026-12-08" : "2026-12-09";
    await cached(root, fund, session, session, { capturedAt });
  }
  await prepareMarketHistoryRanges(root, { live: false, fetcher: noNet, clock: () => capturedAt });
  const { attempts, update } = await livePass(root, capturedAt, "2026-12-10", 6);
  assert.ok(attempts.slice(0, 4).every(url => url.pathname.endsWith("/DIA/1h")));
  assert.ok(attempts[6].pathname.endsWith("/TLT/1h"));
  assert.equal(attempts[6].searchParams.get("adjust"), "splits");
  assert.equal(update.funds.TLT, "retained 2026-12-08");
  assert.match(update.failures?.TLT ?? "", /429/);
});

async function officialTltCash(root: string, location = monday, capturedAt = clock()) {
  const folder = join(root, ".consensus/private-firstrate/captures", location);
  const body = JSON.stringify(Object.fromEntries(Object.entries({
    exDate: [20261001, 20261102], totalDistribution: [0.41, 0.343177],
  }).map(([name, value]) => [name, { name, fullName: "performance.distributions.table." + name, value }])));
  await store(join(folder, "issuer-TLT.json"), { url: ETF_CASH_SOURCES.TLT, capturedAt, sha256: sha(body) });
  await writeFile(join(folder, "issuer-TLT.bin"), body, { mode: 0o600 });
  return folder;
}
async function prepareCachedHours(root: string) {
  await prepareMarketHistoryRanges(root, { live: false, fetcher: noNet, clock });
}

test("ordinary TLT preparation pins newly delivered native and issuer inputs without replaying retired controls or admitting an outcome", async t => {
  const root = await temp(t);
  await cached(root, "TLT", monday, monday);
  await prepareCachedHours(root);
  // When day-specific issuer capture was unavailable, the next folder's genuinely post-close original qualifies.
  const issuerDir = await officialTltCash(root, "2026-11-24");
  let requests = 0;
  const sessionClose = exchangeSession(monday)!.closeAt;
  const opts = { cutoff: clock(), environmentKey: "synthetic-free", fetcher: (async (url, init) => {
    requests++;
    assert.equal(String(url), "https://getmarkethistory.com/api/v1/stocks/us/TLT");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    return Response.json({ dataset: "stocks/us", ticker: "TLT", contract: { exchange: "NASDAQ", status: "active" },
      bars: { timeframes: [{ timeframe: "1m", feed: "consolidated", venue: "US consolidated tape", last: sessionClose, updated: sessionClose }] } });
  }) satisfies typeof fetch };
  const run = () => prepareTltBoundaryQualification(root, undefined, opts);
  const [first, concurrent] = await Promise.all([run(), run()]);
  assert.deepEqual(first, concurrent);
  assert.equal(first.status, "candidate_pending");
  assert.equal(first.nativeInputSessions, 1);
  assert.equal(first.settlementSessions, 0);
  assert.equal(first.newSettlementSessions, 0);
  assert.equal(first.pending?.at(-1)?.status, "awaiting_independent_controls");
  assert.equal(first.pending?.at(-1)?.evidenceAvailableAt, clock());
  assert.ok(first.pending?.slice(0, -1).every(row => row.status === "waiting_for_free_hours"));
  const ref = join(root, TLT_PENDING_INPUTS, monday + ".json"), preserved = await readFile(ref, "utf8");
  assert.deepEqual(await run(), first);
  assert.equal(requests, 3); // One anonymous catalogue per invocation; no price or issuer request.
  assert.deepEqual(await readdir(dirname(ref)), [monday + ".json"]);
  assert.equal(await readFile(ref, "utf8"), preserved);
  assert.deepEqual(await defaultEvaluationPrices(root, clock()), []);
  assert.equal(JSON.parse(preserved).issuer.session, "2026-11-24");
  assert.doesNotMatch(preserved, /"open"|"close"|"amount"|"text"/);

  await writeFile(join(issuerDir, "issuer-TLT.bin"), "substituted file");
  assert.equal((await run()).pending?.at(-1)?.status, "saved_proof_invalid");
  assert.equal(await readFile(ref, "utf8"), preserved);
  assert.deepEqual(await defaultEvaluationPrices(root, clock()), []);
});

test("a range-equivalent split series with a different opening and an absent or early issuer keep a new day pending", async t => {
  const bad = await temp(t);
  await cached(bad, "TLT", monday, monday);
  const changed = delivery("TLT", monday, monday, "Asia/Kolkata", "splits");
  changed.text = changed.text.split("\n").filter(Boolean).map(line => {
    const bar = JSON.parse(line);
    if (bar.timestamp === exchangeSession(monday)!.openAt) bar.open += 0.1;
    return JSON.stringify(bar);
  }).join("\n") + "\n";
  changed.sha256 = sha(changed.text);
  await store(join(bad, path, "firstrate-controls", "TLT-" + monday + "-" + monday + "-splits-open.json"), changed);
  await prepareCachedHours(bad);
  assert.equal((await loadMarketHistoryRanges(bad, clock()))?.rows.find(row => row.fund === "TLT")?.session, monday);
  assert.deepEqual(await preparePendingTltInputs(bad, [monday], clock()), [{ session: monday, status: "raw_split_boundaries_disagree" }]);

  const root = await temp(t);
  await cached(root, "TLT", monday, monday);
  await prepareCachedHours(root);
  const waiting = [{ session: monday, status: "waiting_for_postclose_issuer" }];
  assert.deepEqual(await preparePendingTltInputs(root, [monday], clock()), waiting);
  await officialTltCash(root, monday, exchangeSession(monday)!.closeAt);
  assert.deepEqual(await preparePendingTltInputs(root, [monday], clock()), waiting);
  assert.deepEqual(await preparePendingTltInputs(root, [monday], "2026-11-24T12:59:59.000Z"),
    [{ session: monday, status: "waiting_for_free_hours" }]);
  assert.deepEqual(await preparePendingTltInputs(root, ["2026-11-27"], "2026-11-27T23:00:00.000Z"),
    [{ session: "2026-11-27", status: "short_session_auction_required" }]);
  const review = JSON.parse(await readFile(join(root, privateRange, "reviews/TLT", monday + ".json"), "utf8"));
  await store(join(root, privateRange, "objects", review.native[0] + ".json"), {});
  assert.deepEqual(await preparePendingTltInputs(root, [monday], clock()), [{ session: monday, status: "hourly_sources_invalid" }]);
  await assert.rejects(readdir(join(root, TLT_PENDING_INPUTS)), { code: "ENOENT" });
});


test("TLT can retain a post-close issuer delivery before the price bundle and never settles from that alone", async t => {
  const root = await temp(t), day = "2026-12-14", receipt = day + "T21:30:00.000Z";
  const at = day + "T22:00:00.000Z";
  const direct = join(root, ".consensus/private-issuer-dates", day, "TLT");
  const regular = join(root, ".consensus/private-firstrate/captures", day);
  const data = async (dir: string, capturedAt: string, amount = "0.32") => {
    const dates = [20261201, 20261102, 20261001];
    const body = JSON.stringify(Object.fromEntries(Object.entries({
      exDate: dates, recordDate: dates, payableDate: [20261204, 20261105, 20261006],
      totalDistribution: [amount, "0.343177", "0.41"], incomeAmount: [amount, "0.343177", "0.41"],
      longTermCapitalGain: [0, 0, 0], shortTermCapitalGain: [0, 0, 0], returnOnCapital: [0, 0, 0],
    }).map(([name, value]) => [name, {name, fullName: "performance.distributions.table." + name, value}])));
    const url = ETF_CASH_SOURCES.TLT;
    await store(join(dir, "issuer-TLT.json"), {url, responseUrl: url, capturedAt, sha256: sha(body)});
    await writeFile(join(dir, "issuer-TLT.bin"), body, {mode: 0o600});
  };
  await data(direct, receipt);
  const read = (cutoff = at) => readTltObservationIssuer(root, day, cutoff);
  await assert.rejects(read(day + "T21:29:59.999Z"));
  const checked = await read();
  assert.equal(checked?.location.kind, "issuer");
  assert.equal(checked?.cash.length, 3);
  assert.equal(checked?.capturedAt, receipt);
  await cached(root, "TLT", day, day, {capturedAt: at, throughClock: day + "T21:55:00.000Z"});
  await prepareMarketHistoryRanges(root, {live: false, fetcher: noNet, clock: () => at});
  const pending = () => preparePendingTltInputs(root, [day], at);
  const results = await pending();
  assert.equal(results[0].status, "awaiting_independent_controls");
  const saved = JSON.parse(await readFile(join(root, TLT_PENDING_INPUTS, day + ".json"), "utf8"));
  assert.equal(saved.issuer.kind, "issuer");
  assert.equal(saved.issuer.sha256, checked?.sha256);
  const later = day + "T21:58:00.000Z";
  await data(regular, later);
  await rm(join(regular, "issuer-TLT.bin"));
  await assert.rejects(read());
  await data(regular, later);
  assert.deepEqual(await read(), checked);
  assert.deepEqual(await pending(), results);
  await data(regular, later, "0.320001");
  await assert.rejects(read());
  assert.deepEqual(await read(receipt), checked);
  assert.equal((await pending())[0].status, "saved_proof_invalid");
  await data(regular, later);
  await writeFile(join(direct, "issuer-TLT.bin"), "changed");
  await assert.rejects(read());
  assert.equal((await pending())[0].status, "saved_proof_invalid");
  assert.deepEqual(await defaultEvaluationPrices(root, at), []);
});

test("a multi-day TLT delivery retains both recent sessions when the provider advances beyond an unreviewed date", async t => {
  const root = await temp(t), friday = "2026-11-20";
  await cached(root, "TLT", friday, monday);
  await officialTltCash(root);
  const ranges = await prepareMarketHistoryRanges(root, { live: false, fetcher: noNet, clock });
  assert.equal(ranges.funds.TLT, "verified " + monday);
  assert.equal(ranges.rows.find(row => row.fund === "TLT")?.session, monday);
  assert.deepEqual((await readdir(join(root, privateRange, "reviews/TLT"))).sort(), [friday + ".json", monday + ".json"]);
  const pending = await preparePendingTltInputs(root, [friday, monday], clock());
  assert.deepEqual(pending.map(row => [row.session, row.status]), [
    [friday, "awaiting_independent_controls"], [monday, "awaiting_independent_controls"],
  ]);
  assert.notEqual(pending[0].receipt, pending[1].receipt);
  assert.deepEqual(await defaultEvaluationPrices(root, clock()), []);
});

test("an expired Friday is repaired from its raw pair and two missing split grids without replacing the latest row", async t => {
  const root = await temp(t);
  const friday = "2026-11-20", previous = "2026-11-19", latest = "2026-11-25";
  // The Friday delivery ran out of quota before any fund completed its first review.
  await livePass(root, morning(monday), friday, 0);
  await cached(root, "TLT", friday, monday, { capturedAt: clock() }, "raw");
  const at = morning("2026-11-27");
  for (const fund of RANGE_FUNDS) {
    await cached(root, fund, monday, latest, { capturedAt: morning("2026-11-26") });
    if (fund !== "TLT") await cached(root, fund, previous, friday, { capturedAt: morning(monday) });
  }
  await prepareMarketHistoryRanges(root, { live: false, fetcher: noNet, clock: () => morning("2026-11-26") });
  const current = await reviewedMarketHistoryRangeSources(root, "TLT", latest, at);
  assert.ok(current);
  assert.equal(await reviewedMarketHistoryRangeSources(root, "TLT", friday, at), null);
  const { update, attempts } = await livePass(root, at, latest);
  assert.equal(attempts.length, 2);
  assert.ok(attempts.every(url => url.pathname.endsWith("/TLT/1h") &&
    url.searchParams.get("adjust") === "splits" && url.searchParams.get("end") === friday));
  assert.deepEqual(update.verifiedSessions.TLT, [friday]);
  assert.deepEqual(update.pending.TLT, []);
  assert.equal(update.funds.TLT, "retained " + latest);
  assert.equal((await reviewedMarketHistoryRangeSources(root, "TLT", latest, at))?.row.receiptSha256, current.row.receiptSha256);
  assert.equal((await reviewedMarketHistoryRangeSources(root, "TLT", friday, at))?.row.verifiedAt, at);
  assert.equal(await reviewedMarketHistoryRangeSources(root, "TLT", friday, morning("2026-11-26")), null);
  assert.equal((await loadMarketHistoryRanges(root, at))?.rows.find(row => row.fund === "TLT")?.session, latest);
  assert.deepEqual((await livePass(root, at, latest)).attempts, []);
  assert.deepEqual(await defaultEvaluationPrices(root, at), []);
});

test("a provider-directed retry uses the original daily claim and later runs reuse the same receipts", async t => {
  const root = await temp(t);
  const p = provider(), attempts: string[] = [];
  const fetcher: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/query/v1/bars/")) {
      attempts.push(url.href);
      if (attempts.length === 11) return Promise.resolve(new Response(null, {
        status: 429, headers: { "Retry-After": "0" },
      }));
    }
    return p.fetcher(input, init);
  };
  const options = { live: true, environmentKey: "fixture", clock, fetcher };
  const result = await prepareMarketHistoryRanges(root, options);
  assert.equal(result.rows.length, 5);
  assert.deepEqual(result.failures, {});
  assert.equal(attempts[10], attempts[11]);
  assert.equal(attempts.length, 21);
  assert.equal(new Set(p.signed).size, 20);
  assert.equal((await readdir(join(root, privateRange, "requests/2026-11-24"))).length, 20);
  assert.deepEqual((await prepareMarketHistoryRanges(root, options)).rows, result.rows);
  assert.equal(attempts.length, 21);
});

test("a saved raw window predating tracking can still recover a missing older split pair", async t => {
  const root = await temp(t), friday = "2026-11-20", latest = "2026-11-25", at = morning("2026-11-27");
  await cached(root, "TLT", friday, monday, { capturedAt: clock() }, "raw");
  for (const fund of RANGE_FUNDS) await cached(root, fund, monday, latest, { capturedAt: morning("2026-11-26") });
  await prepareMarketHistoryRanges(root, { live: false, clock: () => morning("2026-11-26"), fetcher: noNet });
  const { update, attempts } = await livePass(root, at, latest);
  assert.deepEqual(update.verifiedSessions.TLT, [friday]);
  assert.equal(attempts.length, 2);
  assert.ok(attempts.every(url => url.searchParams.get("adjust") === "splits"));
  assert.deepEqual(update.pending.TLT, []);
});

test("an invalid immutable review is reported without blocking another missing session", async t => {
  const root = await temp(t), bad = "2026-12-01", at = morning("2026-12-11"), latest = "2026-12-10";
  const filename = join(root, privateRange, "reviews/TLT", bad + ".json");
  await store(filename, { method: "damaged", recordedAt: morning("2026-12-02") });
  const bytes = await readFile(filename);
  for (const fund of RANGE_FUNDS)
    await cached(root, fund, "2026-12-02", fund === "TLT" ? "2026-12-09" : latest, { capturedAt: at });
  const { update, attempts } = await livePass(root, at, latest);
  assert.equal(attempts.length, 4);
  assert.ok(attempts.every(url => url.searchParams.get("end") === latest));
  assert.equal(update.rows.find(row => row.fund === "TLT")?.session, latest);
  assert.match(update.failures.TLT ?? "", /2026-12-01/);
  assert.deepEqual(update.pending.TLT, [bad]);
  assert.deepEqual(await readFile(filename), bytes);
});

test("one explicitly capped regular window restores ten TLT dates with four claims including the newest close", async t => {
  const root = await temp(t), at = "2026-12-13T05:05:00.000Z", prior = "2026-11-25";
  const from = "2026-11-30", through = "2026-12-11", dates = exchangeSessions(from,through);
  await cached(root,"TLT",prior,prior,{capturedAt:at});
  const providerState = provider({through,capturedAt:at});
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.startsWith("/api/") && !path.endsWith("/TLT")) return new Response("offline",{status:503});
    return providerState.fetcher(input,init);
  };
  const result = await prepareMarketHistoryRanges(root,{ live:true,fetcher,environmentKey:"fixture",clock:()=>at });
  assert.deepEqual(result.verifiedSessions.TLT?.filter(s=>s>=from),dates);
  assert.deepEqual(result.pending.TLT,[]);
  assert.equal(providerState.signed.length,4);
  for(const url of providerState.signed) {
    const q = new URL(url).searchParams;
    assert.equal(q.get("hours"),"regular");
    assert.equal(q.get("limit"),"100");
    assert.equal(q.get("start"),from);
    assert.equal(q.get("end"),through);
  }
  const latest = await reviewedMarketHistoryRangeSources(root,"TLT",through,at);
  assert.equal(latest?.row.session,through);
  assert.equal(latest?.native.every(r => r.headers["x-hours"]==="regular"),true);
  assert.equal((await readdir(join(root,privateRange,"requests/2026-12-13"))).length,4);
  assert.throws(() => etfHourSource("TLT","2026-11-19",through,"exchange","splits","regular"));
});
