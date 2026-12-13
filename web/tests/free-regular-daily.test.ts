import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {collectFreeRegularDaily, loadFreeRegularDaily, loadFreeRegularDailyHistory} from "../lib/consensus/free-regular-daily.ts";
import {MARKET_HISTORY_ETF_IDS} from "../lib/consensus/market-history-boundaries.ts";
import {RANGE_FUNDS, type RangeFund} from "../lib/consensus/regular-session-range.ts";

const at = "2026-11-30T16:00:00.000Z", day = "2026-11-27";
async function setup(t: TestContext) {
  t.mock.timers.enable({apis:["Date"], now: Date.parse(at)});
  const root = await mkdtemp(join(tmpdir(), "tdc-regular-day-"));
  t.after(() => rm(root, {recursive:true, force:true}));
  const path = join(root, ".consensus/private-market-history/free-regular-daily-v1", day + ".json");
  return {root, path};
}
const bar = (symbol: RangeFund, session: string) => ({
  timestamp: session + "T05:00:00Z", symbol, symbol_id: MARKET_HISTORY_ETF_IDS[symbol],
  open: 100, high: 102, low: 98, close: symbol === "TLT" ? 99 : symbol === "QQQ" ? 100 : 101,
  vwap: 100, volume: 8500, trade_count: 42, is_gap: false, gap_fill_method: 0,
});
type Change = (rows: ReturnType<typeof bar>[], headers: Record<string, string>) => void;
function sample(change?: Change, status = 200): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input)), symbol = url.pathname.split("/").at(-2) as RangeFund;
    assert.ok(RANGE_FUNDS.includes(symbol));
    assert.equal(url.href, "https://getmarkethistory.com/api/v1/bars/stocks/us/" + symbol + "/1d?hours=regular&adjust=raw");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "omit");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    const rows = ["2026-11-25", day, "2026-11-30"].map(d => bar(symbol, d));
    const headers: Record<string, string> = {
      "content-type": "application/x-ndjson", date: new Date(at).toUTCString(), "x-session": "exchange America/New_York 00:00",
      "x-hours": "regular", "x-data-through": "2026-11-30T15:59:00Z", "x-feed": "consolidated",
      "x-format": "jsonl", "x-row-count": "3", "x-preview-limit": "100",
    };
    if (symbol === "TLT") change?.(rows, headers);
    return new Response(rows.map(row => JSON.stringify(row)).join("\n"), {headers, status});
  };
}

test("regular daily keeps exact prior short-session close, omits the current day and exposes only directions", async t=>{
  const {root, path} = await setup(t);
  const daily = await collectFreeRegularDaily(root, sample((_r,h) => {h["x-adjustment"] = "raw";}));
  assert.equal(daily.session, day);
  assert.deepEqual(daily.rows.map(r=>r.fund), RANGE_FUNDS);
  assert.deepEqual(daily.rows.map(r=>r.direction), [1,0,1,1,-1]);
  for (const row of daily.rows) {
    assert.deepEqual(Object.keys(row).sort(), ["direction","fund","observedAt","receiptSha256","retrievedAt","session"]);
    assert.equal(row.observedAt, day+"T18:00:00.000Z");
    assert.equal(row.retrievedAt, at);
    assert.match(row.receiptSha256, /^[a-f0-9]{64}$/);
  }
  assert.equal((await loadFreeRegularDailyHistory(root)).length, 10);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(await collectFreeRegularDaily(root, async () => {throw Error("duplicate request");}), daily);
  await assert.rejects(loadFreeRegularDaily(root, "2026-11-30T15:59:59.000Z"), /Unverified/);
  await assert.rejects(loadFreeRegularDaily(root, "2026-12-01T14:00:00.000Z"), /No verified/);
  const stored = JSON.parse(await readFile(path, "utf8"));
  stored.packet.deliveries[0].text += "\n";
  await writeFile(path, JSON.stringify(stored));
  await assert.rejects(collectFreeRegularDaily(root, sample()), /pinned five-fund/);
});

test("a failed delivery cannot seal a partial or adjusted five-fund capture", async t=>{
  const {root,path} = await setup(t);
  for (const [key, value] of Object.entries({
    "x-hours":"extended", "x-feed":"iex", "x-adjustment":"all", "x-adjust":"splits", "x-bars-charged":"1",
    "x-session":"exchange America/New_York 20:00", "x-next-cursor":"another-page", "x-row-count":"4",
    "x-data-through":"2026-11-27T17:59:59Z", date:"Mon, 30 Nov 2026 19:00:00 GMT",
  })) {
    await assert.rejects(collectFreeRegularDaily(root, sample((_r,h) => {h[key]=value;})));
  }
  await assert.rejects(collectFreeRegularDaily(root,sample((_r,h)=>{delete h["x-hours"];})));
  await assert.rejects(collectFreeRegularDaily(root,sample(undefined,206)));
  await assert.rejects(stat(path), {code:"ENOENT"});
});

test("identity, chronology, gap, clock and OHLC failures remain unavailable", async t=>{
  const {root, path} = await setup(t);
  const edits: Change[] = [
    rows=>{rows[0].symbol_id++;}, rows=>{rows[0].symbol="SPY";},
    rows=>{rows[1].is_gap=true;}, rows=>{rows[0].gap_fill_method=1;},
    rows=>{rows[0].timestamp="2026-11-25T04:00:00Z";},
    rows=>{rows[0]=bar("TLT","2026-11-26");}, rows=>{rows[1]=rows[0];},
    rows=>{rows[0]=bar("TLT","2026-11-24");}, rows=>{rows[1].high=95;},
    rows=>{rows[0].volume=0;}, rows=>{rows[1].trade_count=0;},
  ];
  for (const edit of edits) await assert.rejects(collectFreeRegularDaily(root,sample(edit)));
  await assert.rejects(stat(path), {code:"ENOENT"});
});
