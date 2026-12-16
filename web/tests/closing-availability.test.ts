import assert from "node:assert/strict";
import test from "node:test";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";
import {deliveryHealthURL,inspectMinuteDelivery,minuteDeliveryStatus,sessionDeliveryGap} from "../lib/consensus/market-history-health.ts";
import { closingAvailability, closingDelay, readyClosingFunds } from "../lib/consensus/closing-availability.ts";
import { ctaReferenceUrl } from "../lib/consensus/cta-reference.ts";

const day = "2026-12-14";
const at = "2026-12-15T04:45:00.000Z";
const latest = "2026-12-15T00:59:00Z";
const previous = "2026-12-12T00:59:00Z";
const headers = {
  "last-modified": "Tue, 15 Dec 2026 02:26:40 GMT",
  date: "Tue, 15 Dec 2026 04:44:59 GMT",
  "content-type": "application/octet-stream", "content-length": "49000000",
};
function metadata(ticker: string, last = latest) {
  return { ticker, dataset: "stocks/us", contract: { exchange: "NASDAQ", status: "active" },
    bars: { timeframes: [{ timeframe: "1m", feed: "consolidated", venue: "US consolidated tape", last,
      updated: last === previous ? "2026-12-14T04:31:09Z" : "2026-12-15T04:31:09Z" }] } };
}
type Options = { summary?: () => Response; bars?: (fund: string) => Response };
function stub({summary, bars}: Options = {}) {
  const calls: [string, string, string | undefined, string | undefined, boolean][] = [];
  const request = async (url: string, init?: RequestInit) => {
    calls.push([url, init?.method ?? "GET", init?.redirect, init?.credentials, new Headers(init?.headers).has("authorization")]);
    if (url === ctaReferenceUrl(day)) return summary ? summary() : new Response(null, {headers});
    const fund = url.split("/").at(-1)!;
    return bars ? bars(fund) : Response.json(metadata(fund));
  };
  return { calls, request };
}

test("no queries for a live session, a short or closed day, or a date outside this private study", async () => {
  const { calls, request } = stub();
  for (const bad of ["2026-12-11", "2026-12-24", "2026-12-26", "2026-12-32", "2027-01-06"])
    await assert.rejects(closingAvailability(bad, request, "2026-12-26T16:00:00.000Z"));
  const live = await closingAvailability(day, request, day + "T21:00:00.000Z");
  assert.equal(live.readyToCollect, false);
  assert.ok(live.nasdaq.every(f => f.status === "session_open"));
  assert.deepEqual(calls, []);
});

test("hold the CTA request for the four-hour final sweep and require both Nasdaq deliveries", async () => {
  const { calls, request } = stub({bars: f => Response.json(metadata(f, f === "TLT" ? previous : latest))});
  const early = await closingAvailability(day, request, "2026-12-15T00:59:59.999Z");
  assert.equal(early.cta.status, "before_final_window");
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call[1] === "GET"));
  const status = await closingAvailability(day, request, at);
  assert.equal(status.readyToCollect, false);
  assert.equal(status.cta.status, "posted");
  assert.deepEqual(status.nasdaq.map(f => [f.fund,f.status]), [["QQQ","through_close"],["TLT","earlier_session"]]);
});

test("the check needs two public catalogue reads and a single HEAD without price data or authentication", async () => {
  const { calls, request } = stub();
  const status = await closingAvailability(day, request, at);
  assert.equal(status.readyToCollect, true);
  assert.deepEqual(calls, [
    [ctaReferenceUrl(day), "HEAD", "error", "omit", false],
    ...["QQQ","TLT"].map(f => ["https://getmarkethistory.com/api/v1/stocks/us/" + f, "GET", "error", "omit", false]),
  ]);
  assert.deepEqual(status.cta.funds, ["SPY","IWM","DIA"]);
  assert.equal(status.cta.earliestFinal,"2026-12-15T01:00:00.000Z");
  assert.equal(status.purpose,"private_collection_readiness");
});

test("an early, missing, partial, misdated, oversized or failed listing response cannot start collection", async () => {
  const overrides: Record<string,string>[] = [
      {"last-modified": "Tue, 15 Dec 2026 00:59:59 GMT"}, {"last-modified":"2026-12-15"},
      {"last-modified":"Wed, 16 Dec 2026 00:30:00 GMT"}, {"content-range":"bytes 0-12/2300"},
      {"content-length":"0"},{"content-length":"80000001"},{"content-type":"text/html"},
  ];
  const responses = [
    () => new Response(null, { status: 404 }),
    () => new Response(null, { status: 206, headers }),
    () => { throw Error("Private details"); },
    ...overrides.map(override => () => new Response(null, { headers: {...headers,...override} })),
  ];
  for (const summary of responses) {
    const status = await closingAvailability(day, stub({ summary }).request, at);
    assert.equal(status.readyToCollect, false);
    assert.doesNotMatch(JSON.stringify(status), /Private details/);
  }
});

test("reject mismatched identities, wrong clocks, duplicate grids and a metered response", async () => {
  const frame = metadata("QQQ").bars.timeframes[0];
  for (const changed of [
    metadata("TLT"),metadata("QQQ","2026-12-15T04:45:01Z"),metadata("QQQ","2026-12-15T00:59:04Z"),
    { ...metadata("QQQ"), contract:{status:"active",exchange:"ARCA"} },
    { ...metadata("QQQ"), bars:{timeframes:[frame,frame]} },
    { ...metadata("QQQ"), bars:{timeframes:[{...frame,feed:"iex"}]} },
    { ...metadata("QQQ"), bars:{timeframes:[{...frame,updated:"2026-12-16T01:30:00Z"}]} },
    null,
  ]) {
    const {request} = stub({bars:f => f === "TLT" ? Response.json(metadata(f)) :
      changed ? Response.json(changed) : Response.json(metadata(f), { headers: {"x-bars-charged":"1"} }) });
    const status = await closingAvailability(day,request,at);
    assert.equal(status.readyToCollect,false);
    assert.equal(status.nasdaq[0].status,"check_failed");
  }
});
function health(){
  return {checked_at:"2026-12-15T04:44:00Z",api:"ok",
    datasets:[{id:"stocks/us",state:"failed",next_refresh:"2026-12-15T12:00:00Z"}],
    feeds:[
      {source:"stocks/us",timeframe:"1d",state:"ok",last_run:"2026-12-15T04:30Z",last_ok:"2026-12-15T04:30Z"},
      {source:"stocks/us",timeframe:"1m",state:"failed",last_run:"2026-12-15T04:00Z",last_ok:"2026-12-14T04:53Z"}]};
}
test("group CTA independently from both Nasdaq tickers, without buying any bars",async()=>{
  const availability=(posted:boolean,ok:string[])=>closingAvailability(day,stub({
    summary:()=>posted?new Response(null,{headers}):new Response(null,{status:404}),
    bars:f=>Response.json(metadata(f,ok.includes(f)?latest:previous)),
  }).request,at);
  for(const posted of [true,false])for(const ticker of [[],["TLT"],["QQQ"],["QQQ","TLT"]]){
    const status=await availability(posted,ticker);
    assert.deepEqual([...readyClosingFunds(status)],[...(posted?["SPY","IWM","DIA"]:[]),...ticker]);
    assert.equal(status.readyToCollect,posted&&ticker.length===2);
  }
  let hits=0;
  const count=async()=>{hits++;throw Error("unexpected call")};
  assert.equal(await closingDelay(await availability(false,["QQQ","TLT"]),count),null);
  assert.equal(await closingDelay(await closingAvailability(day,count,day+"T21:00:00.000Z"),count),null);
  assert.equal(hits,0);
});
test("a healthy site and later daily job cannot mask a failed minute delivery",async()=>{
  const result=minuteDeliveryStatus(health(),at);
  assert.equal(result.state,"failed");
  assert.equal(result.lastOk,"2026-12-14T04:53:00.000Z");
  assert.equal(result.nextDatasetRefresh,"2026-12-15T12:00:00.000Z");
  for(const code of [200,503]){
    const arrival=await inspectMinuteDelivery(async(url,init)=>{
      assert.equal(url,deliveryHealthURL);
      assert.equal(init?.credentials,"omit");
      assert.equal(init?.redirect,"error");
      assert.equal(new Headers(init?.headers).has("authorization"),false);
      return Response.json(health(),{status:code});
    },()=>at);
    assert.deepEqual(arrival,result);
  }
  const s=health();
  s.datasets[0].next_refresh="2026-12-15T04:00:00Z";
  assert.equal(minuteDeliveryStatus(s,at).nextDatasetRefresh,null);
});
test("provider status is advisory and must be current, unique and unmetered",async()=>{
  const delayed=await closingAvailability(day,stub({bars:f=>Response.json(metadata(f,previous))}).request,at);
  assert.equal((await closingDelay(delayed,async()=>{throw Error("offline")}))?.state,"unconfirmed");
  assert.deepEqual([...readyClosingFunds(delayed)],["SPY","IWM","DIA"]);
  for(const edit of [
    (s:ReturnType<typeof health>)=>s.feeds.pop(),
    (s:ReturnType<typeof health>)=>s.feeds.push(s.feeds[1]),
    (s:ReturnType<typeof health>)=>s.datasets[0].id="options/us",
    (s:ReturnType<typeof health>)=>s.checked_at="2026-12-15T04:12:00Z",
    (s:ReturnType<typeof health>)=>s.feeds[1].last_ok="2026-12-15T04:33Z",
    (s:ReturnType<typeof health>)=>s.feeds[1].last_run="2026-12-15T05:33Z",
    (s:ReturnType<typeof health>)=>s.feeds[1].state="unknown_future_state",
  ]){
    const s=health();edit(s);assert.throws(()=>minuteDeliveryStatus(s,at));
  }
  for(const r of [Response.json(health(),{headers:{"x-bars-charged":"100"}}),new Response("other"),
    Response.json({...health(),text:"a".repeat(250000)})])
    assert.equal((await inspectMinuteDelivery(async()=>r,()=>at)).state,"unconfirmed");
});
test("only a real gap in an expected strip triggers a provider check, without copying observations",async()=>{
  const funds=RANGE_FUNDS.map(fund=>({fund,regular:{session:day,direction:1 as const},
    premarket:{session:day,changePct:7.613,expiresAt:"2026-12-15T14:30:00.000Z"}}));
  let hits=0;
  const read=async()=>{hits++;return Response.json(health());};
  const checkedAt="2026-12-15T12:45:00.000Z";
  assert.equal(await sessionDeliveryGap({checkedAt,funds},read,()=>at),null);
  const gap=funds.map(r=>r.fund==="QQQ"?{...r,premarket:null}:r);
  assert.equal(await sessionDeliveryGap({checkedAt:"2026-12-15T14:30:00.000Z",funds:gap},read,()=>at),null);
  assert.equal(hits,0);
  const result=await sessionDeliveryGap({checkedAt,funds:gap},read,()=>at);
  assert.equal(hits,1);
  assert.equal(result?.minuteFeed.state,"failed");
  assert.deepEqual(result?.regular,[]);
  assert.deepEqual(result?.premarket,["QQQ"]);
  assert.doesNotMatch(JSON.stringify(result),/changePct|7\.613|direction/);
});
