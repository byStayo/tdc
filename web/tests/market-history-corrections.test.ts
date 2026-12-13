import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewMarketHistoryCorrections } from "../lib/consensus/market-history-corrections.ts";
import { collectFreeRegularDaily } from "../lib/consensus/free-regular-daily.ts";
import { MARKET_HISTORY_ETF_IDS } from "../lib/consensus/market-history-boundaries.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";

const window = { from: "2026-11-25", through: "2026-11-27" };
const daily = "2026-11-28T16:00:00.327Z", capture = "2026-11-29T16:30:00.000Z";
const revision = { id: "auction-addition", dataset: "stocks/us", feed: "consolidated", timeframe: "1h",
  published_at: "2026-11-28T15:59:59Z", start: "2026-11-25T20:00:00Z", end: "2026-11-27T18:00:00Z",
  change: "replaced", fields: ["volume","trade_count","vwap"], rows: 2, note: "never include source notes in reports" };

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "tdc-corrections-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(daily) });
  await collectFreeRegularDaily(root, async input => {
    const symbol = new URL(String(input)).pathname.split("/").at(-2) as RangeFund;
    const rows = [window.from, window.through].map(day => JSON.stringify({
      timestamp: day + "T05:00:00Z", symbol, symbol_id: MARKET_HISTORY_ETF_IDS[symbol],
      open: 10, high: 12, low: 8, close: 11, vwap: 10, volume: 2000, trade_count: 80, is_gap: false, gap_fill_method: 0,
    }));
    return new Response(rows.join("\n"), { headers: { date: new Date().toUTCString(), "content-type": "application/x-ndjson",
      "x-session": "exchange America/New_York 00:00", "x-hours": "regular", "x-format": "jsonl", "x-feed": "consolidated",
      "x-preview-limit": "100", "x-row-count": "2", "x-data-through": "2026-11-27T18:00:00Z" } });
  });
  t.mock.timers.setTime(Date.parse(capture));
  const home = join(root, ".consensus/private-market-history"), dir = join(home, "corrections-v1");
  return { root, dir, dailyFile: join(home, "free-regular-daily-v1", window.through + ".json"),
    file: join(dir, "2026-11-29-2026-11-25-2026-11-27.json") };
}

type Body = { corrections: (typeof revision & { ticker: string })[]; next_cursor: string | null };
function logs(edit?: (body: Body, fund: RangeFund, headers: Record<string, string>) => void, status = 200): typeof fetch {
  return async (input, init) => {
    const fund = new URL(String(input)).searchParams.get("ticker") as RangeFund;
    assert.ok(RANGE_FUNDS.includes(fund));
    assert.equal(input, "https://getmarkethistory.com/api/v1/corrections?dataset=stocks/us&ticker=" + fund);
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.deepEqual([...new Headers(init?.headers).keys()], ["accept"]);
    const body: Body = { corrections: [{ ...revision, ticker: fund }], next_cursor: null };
    const headers = { date: new Date().toUTCString(), "content-type": "application/json" };
    edit?.(body, fund, headers);
    return new Response(JSON.stringify(body), { headers, status });
  };
}

test("five complete keyless logs seal together, replay offline and never publish a price or raw note", async t => {
  const { root, file, dir } = await setup(t);
  const requests: string[] = [];
  const report = await reviewMarketHistoryCorrections(root, window, { live: true,
    fetcher: logs((body, fund) => {
      requests.push(fund);
      if (fund === "QQQ") body.corrections = [];
    }) });
  assert.deepEqual(requests, RANGE_FUNDS);
  assert.equal(report.fundSessions, 10);
  assert.equal(report.overlappingRevisions, 4);
  assert.equal(report.possibleDailyOhlcRevisions, 0);
  assert.equal(report.reviewNeeded, false);
  assert.equal(report.funds[1].status, "no-overlapping-revision");
  assert.equal(report.funds[0].status, "no-applicable-daily-ohlc-revision");
  const record = report.funds[0].overlaps[0];
  assert.equal(record.timeframe, "1h");
  assert.deepEqual(record.fields, revision.fields);
  assert.deepEqual(record.candidateSessions, [window.from, window.through]);
  assert.deepEqual(record.possibleDailyOhlcSessions, []);
  assert.equal(record.timing, "before-capture");
  assert.doesNotMatch(JSON.stringify(report), /never include|symbol_id|"text"|"headers"/);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const raw = await readFile(file, "utf8");
  assert.doesNotMatch(raw, /symbol_id|x-data-through/);
  for (const live of [false, true]) assert.deepEqual(await reviewMarketHistoryCorrections(root, window,
    { live, fetcher: async () => { throw Error("duplicate network call"); } }), report);
  assert.equal(await readFile(file, "utf8"), raw);
  await assert.rejects(reviewMarketHistoryCorrections(root, window, { asOf: "2026-11-29T16:29:59.999Z" }));
  await assert.rejects(reviewMarketHistoryCorrections(root, window, { live: true, asOf: capture }));
});

test("short session, holiday, half-open ranges and first/last minutes distinguish daily boundaries", async t => {
  const { root } = await setup(t);
  const report = await reviewMarketHistoryCorrections(root, window, { live: true, fetcher: logs((body, ticker) => {
    const base = { ...revision, ticker, rows: 1, timeframe: "1m", published_at: "2026-11-28T16:00:01Z" };
    body.corrections = [
      { ...base, id: "holiday", fields: ["high"], start: "2026-11-26T15:00:00Z", end: "2026-11-26T15:01:00Z" },
      { ...base, id: "pre", fields: ["open"], start: "2026-11-27T14:29:00Z", end: "2026-11-27T14:30:00Z" },
      { ...base, id: "post", fields: ["close"], start: "2026-11-27T18:00:00Z", end: "2026-11-27T18:01:00Z" },
      { ...base, id: "open", fields: ["open"], start: "2026-11-27T14:30:00Z", end: "2026-11-27T14:31:00Z" },
      { ...base, id: "middle", fields: ["open","close"], start: "2026-11-27T14:31:00Z", end: "2026-11-27T17:59:00Z" },
      { ...base, id: "close", fields: ["close"], start: "2026-11-27T17:59:00Z", end: "2026-11-27T18:00:00Z" },
      { ...base, id: "hour", timeframe: "1h", fields: ["close"], start: "2026-11-27T17:00:00Z", end: "2026-11-27T18:00:00Z" },
      { ...base, id: "daily", timeframe: "1d", fields: ["low"], start: "2026-11-25T05:00:00Z", end: "2026-11-27T05:00:00Z" },
    ];
  }) });
  assert.equal(report.reviewNeeded, true);
  assert.equal(report.possibleDailyOhlcRevisions, 15);
  for (const result of report.funds) {
    assert.equal(result.status, "daily-ohlc-review-needed");
    assert.deepEqual(result.overlaps.map(row => row.id), ["open","middle","close","hour","daily"]);
    assert.deepEqual(result.overlaps.map(row => row.possibleDailyOhlcSessions),
      [[window.through], [], [window.through], [], [window.from]]);
    assert.ok(result.overlaps.every(row => row.timing === "after-capture"));
  }
});

test("a source timestamp in the same second is unresolved, and an earlier correction stays historical", async t => {
  const { root } = await setup(t);
  const report = await reviewMarketHistoryCorrections(root, window, { live: true, fetcher: logs((body, fund) => {
    const row = body.corrections[0];
    row.timeframe = "1m";
    row.fields = ["high"];
    if (fund === "TLT") row.published_at = "2026-11-28T16:00:00Z";
  }) });
  assert.equal(report.reviewNeeded, true);
  assert.equal(report.funds[0].status, "daily-ohlc-revision-before-capture");
  assert.equal(report.funds.at(-1)!.overlaps[0].timing, "uncertain");
});

test("missing, paginated, charged, stale, misidentified or inconsistent logs never seal partial results", async t => {
  const { root, dir } = await setup(t);
  await assert.rejects(reviewMarketHistoryCorrections(root, window));
  const invalid = [
    { ticker: "SPY" }, { dataset: "options/us" }, { feed: "iex" }, { fields: ["unknown"] }, { fields: [] },
    { rows: 0 }, { change: "unknown" }, { timeframe: "1w" }, { published_at: "2026-11-29T16:30:01Z" },
    { start: "2026-02-31T15:00:00Z" }, { start: revision.end },
  ];
  const malformed: typeof fetch[] = [
    logs(undefined, 206), logs(b => { b.next_cursor = "second"; }),
    logs(b => { b.corrections.push(b.corrections[0]); }),
    logs((_b,_f,h) => { h["x-bars-charged"] = "1"; }),
    logs((_b,_f,h) => { h["date"] = new Date(daily).toUTCString(); }),
    ...invalid.map(entry => logs((b, f) => { if (f === "TLT") Object.assign(b.corrections[0], entry); })),
  ];
  for (const fetcher of malformed) await assert.rejects(reviewMarketHistoryCorrections(root, window, { live: true, fetcher }));
  assert.deepEqual(await readdir(dir), []);
});

test("replay rejects altered public corrections or changed daily capture metadata", async t => {
  const { root, dailyFile, file } = await setup(t);
  await reviewMarketHistoryCorrections(root, window, { live: true, fetcher: logs() });
  const raw = await readFile(file, "utf8");
  await writeFile(file, raw.replace("auction-addition", "untrusted-change"));
  await assert.rejects(reviewMarketHistoryCorrections(root, window), /changed/);
  await writeFile(file, raw);
  await writeFile(dailyFile, (await readFile(dailyFile, "utf8")).replace(daily, capture));
  await assert.rejects(reviewMarketHistoryCorrections(root, window), /daily packet/);
});

test("later activity backfills are flagged separately and never change a previous day's replay", async t => {
  const { root, dir } = await setup(t);
  const old = await reviewMarketHistoryCorrections(root, window, { live: true, fetcher: logs() });
  t.mock.timers.setTime(Date.parse("2026-11-30T18:00:00.000Z"));
  const latest = await reviewMarketHistoryCorrections(root, window, { live: true, fetcher: logs((body, fund) => {
    if (fund === "IWM") body.corrections[0].published_at = "2026-11-30T11:30:00Z";
  }) });
  assert.equal(latest.reviewNeeded, true);
  assert.equal(latest.possibleDailyOhlcRevisions, 0);
  assert.equal(latest.funds[2].overlaps[0].timing, "after-capture");
  assert.equal(latest.funds[2].status, "no-applicable-daily-ohlc-revision");
  assert.equal((await readdir(dir)).length, 2);
  assert.deepEqual(await reviewMarketHistoryCorrections(root, window), latest);
  assert.deepEqual(await reviewMarketHistoryCorrections(root, window, { asOf: capture }), old);
});
