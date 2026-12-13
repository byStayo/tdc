import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { EOD_REVIEW_DAYS as days } from "../lib/consensus/december-price-review.ts";
import { compareSourceAgreement as check, decodeChartReceipt } from "../lib/consensus/price-source-agreement.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import { digest } from "../lib/consensus/history.ts";
import { privatePriceSummary, PRICE_REVIEW_METHOD } from "../lib/consensus/private-price-status.ts";
import { renderPriceComparison } from "../lib/consensus/private-study-board.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";

const day="2026-11-27";
const cash=[{session:"2026-12-01",amount:0.55}];
const fixture=()=>{
  const bars=days.map((session,i)=>({session,open:100+i*0.1,close:100.25+i*0.1}));
  const tape={regular:bars,split:structuredClone(bars),chart:structuredClone(bars),summary:structuredClone(bars)};
  const listing={symbol:"TLT" as const,from:"2026-11-19",through:days.at(-1)!,shortVolumeMatched:true,
    rows:bars.slice(5).map(r=>({session:r.session,price:r.close,earlyClose:r.session===day}))};
  return {tape,listing};
};
test("two agreeing daily sources and actual closing matches cannot approve an opening execution",()=>{
  const {tape,listing}=fixture();
  const result=check("TLT",days,tape,cash,listing);
  assert.equal(result.withinLimits,21);
  assert.equal(result.listing?.matched,16);
  assert.equal(result.listing?.openingExecutionsVerified,0);
  assert.equal(result.weekly.withinLimits,17);
  assert.equal(result.monthly.withinLimits,1);
  assert.deepEqual(result.payments,[{session:"2026-12-01",basisMatches:true}]);
  assert.equal(result.settlements,0);
  assert.equal(result.eligibleForTraining,false);
  assert.doesNotMatch(JSON.stringify(result),/"(amount|open|close|price|return|direction|label|target)":/);
});
test("a daily price mismatch contaminates only intersecting windows and cannot hide in totals",()=>{
  const {tape,listing}=fixture();
  const i=days.indexOf("2026-11-20");
  for (const r of [tape.chart,tape.summary])r[i].close+=0.2;
  listing.rows[i-5].price=tape.chart[i].close;
  const r=check("TLT",days,tape,cash,listing);
  assert.deepEqual(r.exceptions,[{session:days[i],faults:["close_limit"]}]);
  assert.equal(r.equalDailyCloses,21);
  assert.equal(r.alignedDirections,21);
  assert.equal(r.withinLimits,20);
  assert.equal(r.weekly.withinLimits,12);
  assert.equal(r.monthly.withinLimits,0);
});
test("short-day close is a separate check from consolidated limits, opening evidence and share counts",()=>{
  const {tape,listing}=fixture();
  listing.rows.find(x=>x.session===day)!.price+=0.01;
  const r=check("TLT",days,tape,cash,listing);
  assert.deepEqual(r.exceptions,[{session:day,faults:["closing_execution"]}]);
  assert.equal(r.listing?.matched,15);
  assert.deepEqual(r.listing?.regularCloseDiffersOnEarlyDays,[day]);
  assert.equal(r.listing?.shortVolumeMatched,true);
  assert.equal(r.listing?.openingExecutionsVerified,0);
});
test("a missing observation, wrong ETF or invalid close clock fails the replay",()=>{
  const {tape,listing}=fixture();
  assert.throws(()=>check("QQQ",days,tape,cash,listing));
  assert.throws(()=>check("TLT",days,tape,cash,null));
  assert.throws(()=>check("TLT",days,tape,cash,{...listing,rows:listing.rows.slice(1)}));
  assert.throws(()=>check("TLT",days,tape,cash,{...listing,rows:listing.rows.map(r=>({...r,earlyClose:false}))}));
  for(const field of ["chart","regular","summary","split"] as const){
    const damaged=structuredClone(tape);
    damaged[field][5].open=NaN;
    assert.throws(()=>check("TLT",days,damaged,cash,listing));
    assert.throws(()=>check("TLT",days,{...tape,[field]:tape[field].slice(1)},cash,listing));
  }
  assert.throws(()=>check("TLT",days.slice(1),tape,cash,listing));
  assert.equal(check("SPY",days,tape,[],null).listing,null);
});
test("dividend basis uses the previous trading session and rejects an exactly half-payment gap",()=>{
  const {tape,listing}=fixture();
  const dates=[{session:"2026-11-30",amount:0.125}];
  const j=days.indexOf(day);
  for(const arr of [tape.summary,tape.chart])arr[j].close+=0.0625;
  listing.rows[j-5].price=tape.summary[j].close;
  const r=check("TLT",days,tape,dates,listing);
  assert.deepEqual(r.payments,[{session:"2026-11-30",basisMatches:false}]);
  assert.deepEqual(r.exceptions,[{session:"2026-11-30",faults:["cash_basis"]}]);
  assert.throws(()=>check("TLT",days,tape,[...cash,...cash],listing));
  assert.throws(()=>check("TLT",days,tape,[{session:days[0],amount:1}],listing));
  assert.throws(()=>check("TLT",days,tape,[{session:days[1],amount:101}],listing));
});
test("strict split control, adjusted holding signs, and nonmatching daily fields remain visible",()=>{
  const {tape,listing}=fixture();
  tape.split[0].open+=0.01;
  tape.chart[1].open+=0.01;
  tape.summary[2].close+=0.01;
  const r=check("TLT",days,tape,cash,listing);
  assert.equal(r.equalDailyOpens,20);
  assert.equal(r.equalDailyCloses,20);
  assert.equal(r.regularSplitEqual,20);
  assert.equal(r.withinLimits,18);
  assert.equal(r.weekly.withinLimits,14);
  assert.equal(r.monthly.withinLimits,0);
});
test("chart parser pins ticker, date, source bytes and completed New York days",()=>{
  const receipt={path:"stocks/chart?ticker=TLT&timeframe=1Y",retrievedAt:"2026-12-13T05:32:17.493Z"};
  const bytes=Buffer.from(JSON.stringify(days.map(session=>({
    timestamp:Date.parse(newYorkTimestamp(session.replaceAll("-","")+"T000000")!),open:100,high:106,low:99,
    close:104,session:null,volume:1234,adjusted:true}))));
  const meta={...receipt,sha256:createHash("sha256").update(bytes).digest("hex")};
  assert.equal(decodeChartReceipt("TLT",meta,bytes,days,receipt.retrievedAt).length,21);
  assert.throws(()=>decodeChartReceipt("QQQ",meta,bytes,days,receipt.retrievedAt));
  assert.throws(()=>decodeChartReceipt("TLT",meta,bytes,days,"2026-12-13T05:00:00.000Z"));
  assert.throws(()=>decodeChartReceipt("TLT",meta,bytes.subarray(0,-1),days,receipt.retrievedAt));
  assert.throws(()=>decodeChartReceipt("TLT",{...meta,retrievedAt:"2026-12-11T17:00:00.000Z"},bytes,days,receipt.retrievedAt));
});

test("local price table fails shut on changed receipts, future verification or an unreviewed fund",()=>{
  const {tape,listing}=fixture();
  const checks=RANGE_FUNDS.map(f=>({result:check(f,days,tape,f==="TLT"?cash:[],
    f==="QQQ" || f==="TLT" ? {...listing,symbol:f}:null), evidence:"never-shown-token"}));
  const method=PRICE_REVIEW_METHOD;
  const r={method,from:days[0],through:days.at(-1)!,checks};
  const now="2026-12-13T06:18:11.000Z";
  const stamp={method,checkedAt:now,sha256:digest(r)};
  const projected=privatePriceSummary(r,stamp,now);
  const page=renderPriceComparison(projected);
  assert.match(page,/32 of 32 Nasdaq/);
  assert.match(page,/105 of 105 opens/);
  assert.match(page,/TLT 2026-12-01/);
  assert.doesNotMatch(page,/never-shown-token|amount|sha256/);
  assert.equal(renderPriceComparison(null),"");
  assert.match(renderPriceComparison("review"),/Verify the private/);
  assert.throws(()=>privatePriceSummary(r,stamp,"2026-12-13T02:00:00.000Z"));
  checks[0].evidence="changed";
  assert.throws(()=>privatePriceSummary(r,stamp,now));
  checks[0]=checks[1];
  assert.throws(()=>privatePriceSummary(r,{...stamp,sha256:digest(r)},now));
});
