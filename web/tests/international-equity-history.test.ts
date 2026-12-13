import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp, rm, stat} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {extendedResearchSession} from "../lib/consensus/extended-research-calendar.ts";
import {INTERNATIONAL_FUNDS} from "../lib/consensus/international-equity.ts";
import {
  checkInternationalHistory, internationalDates, internationalDirectory, internationalHistory,
  internationalHistoryUrl, type Original,
} from "../lib/consensus/international-equity-history.ts";
import {priorInternationalRows, measureInternational} from "../lib/consensus/international-equity-study.ts";
import {newYorkTimestamp} from "../lib/consensus/time.ts";
const cutoff = "2026-12-13T06:39:39.000Z";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const receipt = (): Original => {
  const text = internationalDates.map(d => JSON.stringify({
    timestamp:newYorkTimestamp(d.replaceAll("-","") + "T000000"),symbol:"VXUS",symbol_id:12378,open:100,high:110,
    low:89,close:100.37,vwap:100,volume:1000,trade_count:70,is_gap:false,gap_fill_method:0,
  })).join("\n");
  return {
    source:internationalHistoryUrl("VXUS"), text, sha256:digest(text), receivedAt:cutoff,
    headers: {date:new Date(cutoff).toUTCString(),"x-data-through":"2026-11-02T22:00:00Z",
      "content-type":"application/x-ndjson","x-hours":"regular","x-session":"exchange America/New_York 00:00",
      "x-format":"jsonl","x-feed":"consolidated","x-bars-charged":"1300","x-bars-paid-remaining":"0",
      "x-bars-remaining":"15500","x-row-count":"1213"},
  };
};

test("prelaunch history needs the full calendar and a verified free regular download", () => {
  const r = receipt();
  assert.equal(internationalDates.length,1213);
  assert.deepEqual(checkInternationalHistory("VXUS",r,cutoff),Array(1213).fill(0.4));
  for (const [k,v] of Object.entries({"x-adjust":"all","x-feed":"iex","x-next-cursor":"2","x-hours":"extended",
    "x-cap-remaining":"123","x-bars-charged":"1400","x-bars-remaining":"9999","x-row-count":"1212",
    "x-data-through":"2026-11-02T20:59:59Z","x-bars-paid-remaining":"5"}))
    assert.throws(() => checkInternationalHistory("VXUS",{...r,headers:{...r.headers,[k]:v}},cutoff));
  assert.throws(() => checkInternationalHistory("VXUS",r,"2026-12-11T13:00:00.000Z"));
  assert.throws(() => checkInternationalHistory("EWC",r,cutoff));
  const text = r.text.replace("2022-01-03","2022-01-04");
  assert.throws(() => checkInternationalHistory("VXUS",{...r,text,sha256:digest(text)},cutoff));
  assert.throws(() => checkInternationalHistory("VXUS",{...r,text:r.text+"\n"},cutoff));
});

test("missing or mixed balances stop before any history request", async t => {
  const root = await mkdtemp(join(tmpdir(),"international-account-check-"));
  const before = process.env.MARKET_HISTORY_KEY;
  t.after(async () => {
    if (before === undefined) delete process.env.MARKET_HISTORY_KEY;
    else process.env.MARKET_HISTORY_KEY = before;
    await rm(root,{recursive:true,force:true});
  });
  process.env.MARKET_HISTORY_KEY="synthetic";
  let calls = 0;
  for (const [remaining,paid] of [["11299","0"],["50000","1"],["15000",""]]) {
    await assert.rejects(internationalHistory(root,{live:true,fetcher:async input => {
      calls++;
      assert.match(String(input), /\/fee-rules\?/);
      return new Response("{}", {headers:{"x-bars-remaining":remaining,"x-bars-paid-remaining":paid}});
    }}),/allowance|free-only/);
  }
  assert.equal(calls,3);
  await assert.rejects(stat(join(internationalDirectory(root),"VXUS.json")), {code:"ENOENT"});
});

test("only prior full sessions are eligible, fund and target dates stay aligned, and changes to today's features cannot leak", () => {
  const funds = INTERNATIONAL_FUNDS.map((fund,j) => ({fund,digest:"f".repeat(64),receivedAt:cutoff,
    values:internationalDates.map((_,i) => [0.4,0.5,0,-0.3,0.2][j] * (i%2?-1:1))}));
  const prices = internationalDates.map((session,i) => ({...extendedResearchSession(session)!,open:100,close:i%3?101:99}));
  const rows = priorInternationalRows("SPY",prices,funds);
  assert.equal(rows[0].id,"SPY:2022-01-04");
  assert.deepEqual(rows[0].features,[Math.log(0.99),0.4,0.25]);
  assert.equal(rows[0].up,1);
  assert.equal(rows.at(-1)!.id,"SPY:2026-11-02");
  assert.ok(!rows.some(r => ["SPY:2025-11-28","SPY:2025-12-01"].includes(r.id)));
  assert.ok(rows.some(r => r.id === "SPY:2025-12-02"));
  funds[0].values[1] = 9;
  prices[1].close = 100;
  const revised = priorInternationalRows("SPY",prices,funds);
  assert.deepEqual(revised[0].features,rows[0].features);
  assert.equal(revised[0].up,0);
  assert.equal(revised[1].features[1],9);
  const test = measureInternational("SPY",rows);
  assert.ok(test.test >= 100 && test.train >= 300 && test.validation >= 100);
  assert.equal(test.improvement,test.control - test.international);
  assert.equal(test.researchPass, test.international < Math.min(test.baseRate, test.coin, test.control) - 0.01);
  assert.throws(() => priorInternationalRows("SPY",prices,funds.slice(1)));
  assert.throws(() => priorInternationalRows("SPY",prices.slice(1),funds));
  prices[0].session = prices[1].session;
  assert.throws(() => priorInternationalRows("SPY",prices,funds));
});
