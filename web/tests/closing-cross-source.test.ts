import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {checkCrossHistory,reviewCrossOriginals} from "../lib/consensus/closing-cross-source.ts";
import {extendedResearchSession} from "../lib/consensus/extended-research-calendar.ts";
import {acquireAuctionHistory,auctionHistoryUrl,type AuctionOriginal} from "../lib/consensus/market-history-auctions.ts";
import {archiveDates} from "../lib/consensus/prelaunch-bar-history.ts";
import {RANGE_FUNDS,type RangeFund} from "../lib/consensus/regular-session-range.ts";

const receivedAt="2026-11-04T09:01:00.000Z";
function sample(fund:RangeFund="TLT",change:Record<string,unknown>={},skip?:string) {
  const days=archiveDates.filter(d=>d!==skip);
  const raw=days.map(day=>JSON.stringify({day,symbol:fund,venue:["TLT","QQQ"].includes(fund)?"Nasdaq":"NYSE Arca",
    condition:"closing_print",size:1999,price:101,printed_at:extendedResearchSession(day)!.closeAt,
    ...(day==="2025-11-28"?change:{})})).join("\n")+"\n";
  return {status:200,source:auctionHistoryUrl(fund),receivedAt,raw,sha256:createHash("sha256").update(raw).digest("hex"),
    headers:{"content-type":"application/x-ndjson","x-format":"jsonl","x-row-count":String(days.length),
      "x-bars-charged":"1300","x-bars-paid-remaining":"0","x-bars-remaining":"12000",
      date:new Date(Date.parse(receivedAt)-30_000).toUTCString()}} satisfies AuctionOriginal;
}

test("validates each venue and all 1,213 dates including early closes",()=>{
  for(const fund of RANGE_FUNDS){
    const data=checkCrossHistory(fund,sample(fund),receivedAt);
    assert.equal(data.coverage,"complete");
    assert.equal(data.rows[0]?.session,archiveDates[0]);
    assert.equal(data.rows.length,1213);
    assert.equal(data.unavailable.length,0);
  }
});
test("never invents an execution when the record only reports an official mark",()=>{
  for(const condition of ["official_close","corrected_close"]){
    const data=checkCrossHistory("TLT",sample("TLT",{condition,size:0}),receivedAt);
    assert.deepEqual(data.unavailable,["2025-11-28"]);
    assert.equal(data.rows[archiveDates.indexOf("2025-11-28")],null);
  }
});
test("rejects wrong symbol, price, execution clock, code, venue and calendar",()=>{
  for(const change of [{price:0},{venue:"NYSE Arca"},{symbol:"QQQ"},{printed_at:"2025-11-28T17:59:59.999999999Z"},
     {printed_at:"2025-11-28T18:15:00Z"},{day:"2025-11-29"},{condition:"late"},{size:99},{size:991.5}])
    assert.throws(()=>checkCrossHistory("TLT",sample("TLT",change),receivedAt));
  const copy=RANGE_FUNDS.map(f=>sample(f,{},["TLT","QQQ"].includes(f)?"2026-08-20":undefined));
  assert.throws(()=>checkCrossHistory("QQQ",copy[1],receivedAt));
  assert.throws(()=>reviewCrossOriginals(copy,receivedAt),/Changed original/);
});
test("rejects altered files, wrong billing and incomplete pages",()=>{
  const cap=sample();
  for(const extra of [{raw:cap.raw+" "},{source:cap.source+"#other"},{receivedAt:"2026-11-05T01:00:00.000Z"},{status:206}])
    assert.throws(()=>checkCrossHistory("TLT",{...cap,...extra},receivedAt));
  for(const extra of [{"x-row-count":"1212"},{"x-bars-charged":"1000"},{"x-bars-paid-remaining":"1"},
    {"x-next-cursor":"page2"},{"x-bars-remaining":"9999"},{"x-format":"csv"}] as Record<string,string>[])
    assert.throws(()=>checkCrossHistory("TLT",{...cap,headers:{...cap.headers,...extra}},receivedAt));
});
test("checks the account before requesting a larger historical delivery",async()=>{
  const calls:string[]=[];
  const fetcher:typeof fetch=async url=>{
    calls.push(new URL(String(url)).pathname);
    return new Response("{}",{status:200,headers:{"x-bars-paid-remaining":"0","x-bars-remaining":"11999"}});
  };
  await assert.rejects(acquireAuctionHistory("unused","SPY",{live:true,fetcher,environmentKey:"fixture"}),/Retaining/);
  assert.deepEqual(calls,["/query/v1/fee-rules"]);
  assert.throws(()=>acquireAuctionHistory("unused","SPY",{}),/explicit/);
});
