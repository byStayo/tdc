import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { collectFuturesOptions, validateFuturesOptions } from "../lib/consensus/futures-options.ts";

const cutoff = "2026-11-10T12:00:00.000Z";
const row = {
  cftc_contract_market_code: "13874A",
  report_date_as_yyyy_mm_dd: "2026-11-03T00:00:00.000",
  market_and_exchange_names: "E-MINI S&P 500 - CHICAGO MERCANTILE EXCHANGE",
  contract_units: "($50 X S&P 500 INDEX)",
};
const futures = { ...row, open_interest_all: "1986532", futonly_or_combined: "FutOnly" };
const combined = { ...row, open_interest_all: "2942595", futonly_or_combined: "Combined" };

async function spy(rows: unknown[]) {
  const text = JSON.stringify(rows);
  const signals = await collectFuturesOptions(async () => ({
    text, retrievedAt: cutoff, sha256: createHash("sha256").update(text).digest("hex"),
  }), () => cutoff);
  return signals.find(signal => signal.id === "tff-options-13874A")!;
}

test("same-week CFTC open interest adds scoped futures options context without a vote", async () => {
  const signal = await spy([futures, combined]);
  assert.equal(signal.status, "available");
  assert.deepEqual(signal.instruments, ["MARKET", "SPY"]);
  assert.deepEqual(signal.directionalInstruments, []);
  assert.deepEqual(signal.scores, { daily: null, weekly: null, monthly: null });
  assert.deepEqual(signal.series, [{ date: "2026-11-03", value: 956063 }]);
  assert.deepEqual(signal.metrics.map(m => m.value), [956063, 1986532, 2942595]);
  assert.doesNotThrow(() => validateFuturesOptions(signal));
  assert.throws(() => validateFuturesOptions({ ...signal, scores: { ...signal.scores, daily: 1 } }));
  assert.throws(() => validateFuturesOptions({ ...signal, series: [{ ...signal.series[0], value: 0 }] }));
  const future = "2026-11-11";
  assert.throws(() => validateFuturesOptions({
    ...signal,
    source: { ...signal.source, observedAt: future },
    series: [{ ...signal.series[0], date: future }],
    metrics: signal.metrics.map(metric => ({ ...metric, date: future })),
  }));
});

test("incomplete, incomparable and conflicting CFTC pairs withhold the observation", async () => {
  for (const rows of [
    [futures],
    [futures, { ...combined, contract_units: "(OTHER UNIT)" }],
    [futures, combined, { ...combined, open_interest_all: "3000000" }],
    [futures, { ...combined, open_interest_all: "1986531" }],
    [futures, combined, { ...combined, report_date_as_yyyy_mm_dd: "2026-11-09T00:00:00.000" }],
  ]) {
    const signal = await spy(rows);
    assert.equal(signal.status, "unavailable");
    assert.equal(signal.series.length, 0);
  }
  const zero = await spy([futures, { ...combined, open_interest_all: futures.open_interest_all }]);
  assert.equal(zero.status, "available");
  assert.equal(zero.series[0]?.value, 0);
});

const previous=(row:typeof combined,n:number,date="2026-10-27")=>({...row,
  report_date_as_yyyy_mm_dd:date+"T00:00:00.000",open_interest_all:String(n)});

test("weekly option changes compare complete, like-for-like interest using the same response",async()=>{
  const earlier=[previous(futures,2000000),previous(combined,3000000)];
  const observed=await spy([futures,...earlier.toReversed(),combined]);
  assert.deepEqual(observed.series,[{date:"2026-10-27",value:1000000},{date:"2026-11-03",value:956063}]);
  assert.deepEqual(observed.metrics.map(m=>m.value),[1000000,2000000,3000000,956063,1986532,2942595]);
  assert.doesNotThrow(()=>validateFuturesOptions(observed));
  const gap=await spy([futures,combined,previous(futures,1,"2026-10-20"),previous(combined,2,"2026-10-20")]);
  assert.deepEqual(gap.series,[observed.series[1]]);
  const swapped=earlier.map(r=>({...r,market_and_exchange_names:"Some other index"}));
  for(const invalid of [[earlier[0]], [...earlier,earlier[0]],swapped,earlier.map(r=>({...r,contract_units:"old units"}))])
    assert.equal((await spy([futures,combined,...invalid])).status,"unavailable");
  assert.throws(()=>validateFuturesOptions({...observed,series:observed.series.toReversed()}));
  assert.throws(()=>validateFuturesOptions({...observed,metrics:observed.metrics.slice(0,3)}));
});

test("a plausible revision to one week must agree with the dated retained bytes",async()=>{
  const {verifyOptionInterest}=await import("../lib/consensus/futures-options.ts");
  const {mkdtemp,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const dir=await mkdtemp(join(tmpdir(),"test-tdc-option-interest-"));
  try{
    const text=JSON.stringify([futures,combined,previous(futures,2000000),previous(combined,3000000)]);
    const rows=await collectFuturesOptions(async()=>({text,sha256:createHash("sha256").update(text).digest("hex"),
      retrievedAt:cutoff}),()=>cutoff,dir);
    const ok=rows.find(s=>s.id==="tff-options-13874A")!;
    assert.equal(ok.series.length,2);
    await verifyOptionInterest(dir,rows,cutoff);
    await assert.rejects(verifyOptionInterest(dir,rows,"2026-11-10T11:59:59.999Z"),/cutoff/);
    const edit=structuredClone(ok);
    edit.series[0].value++;
    edit.metrics[0].value++;
    edit.metrics[2].value++;
    assert.doesNotThrow(()=>validateFuturesOptions(edit));
    await assert.rejects(verifyOptionInterest(dir,[edit],cutoff),/retained/);
    await assert.rejects(verifyOptionInterest(dir,[{...ok,source:{...ok.source,retrievedAt:"2026-11-10T11:59:59.999Z"}}],cutoff));
    await verifyOptionInterest(dir,[await spy([futures,combined])],cutoff);
  }finally{await rm(dir,{recursive:true,force:true});}
});

import {printedInterest,latestOnly,validateOptionPrints,verifyOptionPrints} from "../lib/consensus/option-interest-proof.ts";
import {combinedReportUrl} from "../lib/consensus/option-report-url.ts";
import {safeURL} from "../lib/consensus/public-source.ts";

test("CFTC companion reports accept only the official combined address and dated market",async()=>{
  const target=combinedReportUrl("2026-11-03");
  assert.equal(safeURL(target),target);
  for(const bad of [target+"#f",target+"?a=b",target.replace("110326","110324"),target.replace("options","futures"),
    target.replace("lof","lf"),target.replace("110326","023126"),target.replace("lof","lof/../financial_lof")])
    assert.throws(()=>safeURL(bad));
  const heading="Traders in Financial Futures - Options and Futures Combined Positions as of November 3, 2026";
  const block=[heading,row.market_and_exchange_names+" "+row.contract_units,"CFTC Code #13874A     Open Interest is    2,942,595",
    "Positions","   123 456", "Changes from:    October 27, 2026      Total Change is:   -57,405"," "].join("\r\n");
  const read=(s:string)=>printedInterest(s,"2026-11-03",true,"13874A");
  assert.deepEqual(read(block),{interest:2942595,earlier:"October 27, 2026",delta:-57405});
  assert.throws(()=>printedInterest(block,"2026-11-03",false,"13874A"));
  for(const bad of [block+block,block.replace("2026","2024"),block.replace("$50","$25"),block.replace("13874A","124603"),
    block.replace("2,942,595","294,2,595"),block.replace("57,405","574,05")])assert.throws(()=>read(bad));
  const totals=await spy([futures,combined,previous(futures,2000000),previous(combined,3000000)]);
  assert.throws(()=>validateOptionPrints([totals],cutoff));
  const single=latestOnly([totals]);
  validateFuturesOptions(single[0]);
  assert.deepEqual(single[0].series,[{date:"2026-11-03",value:956063}]);
  assert.equal(single[0].metrics.length,3);
  assert.equal(single[0].metrics[1].value,1986532);
  assert.doesNotThrow(()=>validateOptionPrints(single,cutoff));
  await assert.rejects(verifyOptionPrints("/",[{...single[0],optionInterestReports:[]}],cutoff));
});
