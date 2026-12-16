import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { compareListingExecutions, compareTltShareBasis, completedListingWindow } from "../lib/consensus/listing-comparison.ts";
import { dailySplitUrl, verifyDailySplits, listingCloseUrl, loadListingCloses, tltSplitUrl, verifyListingCloses, verifyTltDailySplits } from "../lib/consensus/market-history-auctions.ts";

const from = "2026-11-25", through = "2026-12-02", days = exchangeSessions(from, through);
const at = "2026-12-03T12:00:00.000Z", delivered = "2026-12-03T11:59:00.000Z";
const prints = days.map(day => ({ symbol: "TLT", venue: "Nasdaq", day, size: 45000,
  condition: "closing_print", price: 101, printed_at: exchangeSession(day)!.closeAt.replace(".000Z",".042044110Z") }));
const daily = days.map(session => ({session,open:100,close:101}));
const signed = days.map(day => ({symbol:"TLT", symbol_id:11418, timestamp:day + "T05:00:00Z", open:100, close:101,
  low:99,high:102,volume:3000,trade_count:200,vwap:100.2,is_gap:false,gap_fill_method:0}));
const balances = {"x-bars-remaining":"45000","x-bars-paid-remaining":"0"};
const headers = { ...balances, date:new Date(delivered).toUTCString(), "x-row-count":String(days.length),
  "content-type":"application/x-ndjson", "x-bars-charged":"1000" };
function capture(rows: unknown[] = prints, basis = false) {
  const raw = rows.map(r => JSON.stringify(r)).join("\n") + "\n";
  return { raw, sha256:createHash("sha256").update(raw).digest("hex"), receivedAt:delivered, status:200,
    source:basis ? tltSplitUrl(from, through) : listingCloseUrl("TLT",from,through),
    headers:basis ? { ...headers, "x-bars-charged":"100","x-hours":"regular","x-feed":"consolidated","x-format":"jsonl",
      "x-session":"exchange America/New_York 00:00","x-data-through":through+"T23:59:00Z" } : headers };
}
const verify = (receipt = capture()) => verifyListingCloses("TLT",from,through,receipt,at);

test("weekly batch follows the last complete exchange week including a holiday Friday", () => {
  for (const last of ["2026-12-11","2026-12-14","2026-12-17"])
    assert.deepEqual(completedListingWindow(last),{from:"2026-11-19",through:"2026-12-11"});
  assert.equal(completedListingWindow("2026-12-24").through,"2026-12-24");
  assert.throws(() => completedListingWindow("2026-12-25"));
  assert.throws(() => listingCloseUrl("TLT","2026-10-02",through));
});

test("listing executions replay both original and explicitly declared JSON Lines deliveries", () => {
  const run = (extra: Record<string,string>) => verify({...capture(),headers:{...headers,...extra}});
  const latest = run({"x-format":"jsonl"});
  assert.deepEqual(latest.rows,verify().rows);
  assert.notEqual(latest.sha256,verify().sha256);
  for (const value of ["","csv","json","JSONL","jsonl, csv","jsonl\r\n"])
    assert.throws(() => run({"x-format":value}));
  for (const k of ["x-hours","x-session","x-feed","x-adjust","x-adjustment"])
    assert.throws(() => run({"x-format":"jsonl",[k]:"regular"}));
});

test("only full-lot executed Nasdaq closes at the correct session clock pass", () => {
  assert.deepEqual(verify().rows.filter(r => r.earlyClose).map(r => r.session), ["2026-11-27"]);
  for (const change of [{condition:"official_close"},{condition:"corrected_close"},{size:0},{size:99},{size:100.1},
    {day:from},{price:-5},{price:"101"},{symbol:"QQQ"},{venue:"NYSE"},{other:true},
    {printed_at:"2026-11-27T17:59:59.999999999Z"},{printed_at:"2026-11-27T18:15:00Z"},
    {printed_at:"2026-11-27T21:00:00Z"},{printed_at:"2026-11-27T18:00:00-05:00"}])
    assert.throws(() => verify(capture(prints.map((r,i) => i===1 ? {...r,...change} : r))));
});

test("retains original order, origin, cutoff, completeness and billing checks on replay", () => {
  const receipt = capture();
  for (const d of [{raw:receipt.raw+" "},{source:receipt.source+"&redirect=1"},{receivedAt:"2026-12-04T00:00:00.000Z"},
    {status:206},{...capture(prints.slice(1))},{...capture([prints[0],...prints])},{...capture([...prints].reverse())}])
    assert.throws(() => verify({...receipt,...d}));
  for (const h of [{"x-bars-paid-remaining":"1"},{"x-cap-remaining":"oops"},{"x-bars-charged":"0"},{"x-row-count":"4"},
    {"x-next-cursor":"more"},{"x-limit-clamped":"1"},{link:"next"},{unknown:"data"},
    {date:"Wed, 02 Dec 2026 21:00:00 GMT"},{"x-data-through":"2026-11-27T21:00:00Z"}])
    assert.throws(() => verify({...receipt,headers:{...headers,...h}}));
});

test("the native split-only control cannot accept a raw request, wrong ID, gap or extended session", () => {
  const c = capture(signed,true);
  assert.deepEqual(verifyTltDailySplits(from,through,c,at).bars,daily);
  for (const d of [{source:c.source.replace("splits","raw")},{headers:{...c.headers,"x-hours":"all"}},
    {headers:{...c.headers,"x-adjust":"raw"}},capture([{...signed[0],symbol_id:9519},...signed.slice(1)],true),
    capture([{...signed[0],is_gap:true},...signed.slice(1)],true)])
    assert.throws(() => verifyTltDailySplits(from,through,{...c,...d},at));
});

test("all five regular share-basis controls require their own ticker, identity and signed source", () => {
  const ids = { SPY:10860,QQQ:9519,IWM:6213,DIA:3116,TLT:11418 } as const;
  for (const symbol of Object.keys(ids) as (keyof typeof ids)[]) {
    const c = capture(signed.map(row => ({ ...row, symbol,symbol_id:ids[symbol] })),true);
    c.source = dailySplitUrl(symbol,from,through);
    assert.deepEqual(verifyDailySplits(symbol,from,through,c,at).bars,daily);
    const other = symbol === "SPY" ? "TLT" : "SPY";
    assert.throws(() => verifyDailySplits(other,from,through,c,at));
    assert.throws(() => verifyDailySplits(other,from,through,{ ...c,source:dailySplitUrl(other,from,through) },at));
  }
});

test("listing and dividend comparisons keep a basis break, prior close gap, direction flip and price exception visible", () => {
  const listing = verify();
  listing.rows[2].price = 99;
  listing.rows[3].price = 102;
  const result = compareListingExecutions(daily,listing);
  assert.deepEqual(result.directionDifferences,[days[2]]);
  assert.deepEqual(result.closeDifferences,[days[2],days[3]]);
  assert.equal(JSON.stringify(result).includes("price"),false);
  const split = daily.map((r,i) => i ? r : {...r,open:50});
  assert.deepEqual(compareTltShareBasis(daily,split,listing,[]).basisDifferences,[from]);
  assert.equal(compareTltShareBasis(daily,daily,listing,[{session:from,amount:0.5}]).status,"prior_close_required");
  listing.rows[4].price = 99.75;
  const raw = compareTltShareBasis(daily,daily,listing,[]);
  const adjusted = compareTltShareBasis(daily,daily,listing,[{session:days[3],amount:0.5}]);
  assert.deepEqual(raw.differentEndDates,[through]);
  assert.deepEqual(adjusted.differentEndDates,[]);
  assert.throws(() => compareListingExecutions(daily.slice(1),listing));
});

test("capture fails closed on mixed credit, pins 0600 once and never overwrites a damaged original", async t => {
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const root = await mkdtemp(join(tmpdir(),"tdc-auction-test-"));
  t.after(() => rm(root,{force:true,recursive:true}));
  let calls = 0, paid = true;
  const fetcher: typeof fetch = async (input,init) => {
    ++calls;
    const url = String(input);
    assert.equal(init?.redirect,"error");
    if (url.includes("/fee-rules?")) return new Response("{}",{headers:{...balances,"x-bars-paid-remaining":paid?"1":"0"}});
    assert.equal(url,capture().source);
    const res = new Response(capture().raw,{headers:{...headers,"x-format":"jsonl"}});
    Object.defineProperty(res,"url",{value:url});
    return res;
  };
  const load = (live = true) => loadListingCloses(root,"TLT",from,through,{live,fetcher,environmentKey:"test-only"});
  assert.equal(await load(false),null);
  assert.equal(calls,0);
  await assert.rejects(load(),/free-only/);
  assert.equal(calls,1);
  paid=false;
  const a = await load();
  assert.deepEqual(await load(),a);
  assert.equal(calls,3);
  const file = join(root,".consensus/private-market-history/listing-auctions-v1","TLT-"+from+"-"+through+".json");
  assert.equal((await stat(file)).mode & 0o777,0o600);
  await writeFile(file,JSON.stringify({...capture(),sha256:"broken"}));
  await assert.rejects(load(),/receipt/);
  assert.equal(calls,3);
});
