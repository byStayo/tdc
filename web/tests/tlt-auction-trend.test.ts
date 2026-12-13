import assert from "node:assert/strict";
import test from "node:test";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { tltCloseSignal } from "../lib/consensus/tlt-close-signal.ts";
import { auctionTrendSignal, newestTltTrend, tltAuctionChanges, validateAuctionTrend } from "../lib/consensus/tlt-auction-trend.ts";
import { verifyTltAuctionOriginals } from "../lib/consensus/tlt-auction-source.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const half="2026-11-27", day="2026-12-11", cutoff="2026-12-12T17:00:00.000Z";
const digest="d".repeat(64);
const fixture=(n=21)=>{
  const sessions=exchangeSessions("2026-11-12",day).slice(-n);
  const bars=sessions.map((session,i)=>({session,open:99+i,close:100+i}));
  const auctions=bars.map(({session,close})=>({session,printedAt:exchangeSession(session)!.closeAt,
    shares:200,price:close,earlyClose:session===half}));
  return {bars,splits:structuredClone(bars),auctions,cash:[{session:"2026-12-01",amount:0.4}]};
};
const compare=(p:ReturnType<typeof fixture>,short=[half])=>tltAuctionChanges(p.bars,p.splits,p.auctions,p.cash,short);
const make=(n=21)=>auctionTrendSignal(compare(fixture(n)),cutoff,digest);

test("the completed-week receipt supports one and five sessions only",()=>{
  const p=fixture(16);
  const event=compare(p);
  assert.deepEqual(event.values,[0.9,4.5]);
  const value=auctionTrendSignal(event,cutoff,digest);
  validateAuctionTrend([value],cutoff);
  assert.equal(value.metrics.length,2);
  assert.deepEqual(value.directionalInstruments,[]);
  assert.deepEqual(value.scores,{daily:null,weekly:null,monthly:null});
  assert.equal(value.source.approvedAt,undefined);
  assert.equal(value.source.releasedAt,null);
  assert.equal(value.source.observedAt,"2026-12-11T21:00:00.000Z");
  assert.doesNotMatch(JSON.stringify(value),/"(shares|price|open|close|amount|cash|raw)":/);
});
test("twenty-session prices apply the actual cash event exactly once to earlier closes only",()=>{
  const p=fixture();
  const before=p.bars.findIndex(r=>r.session===p.cash[0].session)-1;
  const prior=p.bars[before].close;
  const opening=p.bars[0].close*(prior-p.cash[0].amount)/prior;
  const reading=compare(p);
  assert.equal(reading.values.length,4);
  assert.equal(reading.values[2],+(100*(120/opening-1)).toFixed(1));
  const flat=compare({...p,cash:[]});
  assert.equal(flat.values[2],20);
  assert.deepEqual(flat.values.slice(0,2),reading.values.slice(0,2));
  assert.deepEqual(compare({...p,cash:[{session:p.bars[0].session,amount:0.5},...p.cash]}),reading);
  assert.ok(reading.values[3]>0);
  assert.equal(make().metrics[3].label,"Twenty-session daily volatility");
});
test("off-clock, non-execution, missing, inconsistent and misdated controls fail closed",()=>{
  const mutations:((p:ReturnType<typeof fixture>)=>void)[]=[
    p=>p.bars.pop(),p=>p.splits.shift(),p=>p.auctions.pop(),p=>p.splits[5].close+=0.001,
    p=>p.auctions[6].session=p.bars[5].session, p=>p.auctions[8].price=NaN, p=>p.auctions[8].price+=1,
    p=>p.auctions[0].shares=99,p=>p.auctions[9].earlyClose=!p.auctions[9].earlyClose,
    p=>p.auctions[20].printedAt="2026-12-11T20:59:59.999Z",p=>p.auctions[20].printedAt="2026-12-11T21:15:00.000Z",
    p=>p.cash.push(p.cash[0]),p=>p.cash[0].amount=0,p=>p.cash[0].session="2026-11-26",
    p=>{p.cash[0].amount=0.125;p.auctions[p.bars.findIndex(b=>b.session==="2026-12-01")-1].price+=0.0625;},
    p=>{p.bars[19].close=p.splits[19].close=p.auctions[19].price=119.989;p.auctions[20].price=119.986;},
    p=>{p.auctions[20].price+=0.13;p.auctions[19].price-=0.13;},
  ];
  for(const change of mutations){const p=fixture();change(p);assert.throws(()=>compare(p),change.toString());}
  assert.throws(()=>compare(fixture(),[]),/short-session/);
  assert.throws(()=>compare(fixture(),[half,half]));
});
test("clock precision, embargo, null scores, uniqueness and source privacy survive replay",()=>{
  const p=fixture();
  p.auctions[20].printedAt="2026-12-11T21:00:00.327989300Z";
  assert.equal(compare(p).observedAt,"2026-12-11T21:00:00.327Z");
  const s=make();
  validateAuctionTrend([s],cutoff);
  assert.throws(()=>validateAuctionTrend([s,s],cutoff));
  assert.throws(()=>validateAuctionTrend([s],"2026-12-12T16:59:59.999Z"));
  assert.throws(()=>validateAuctionTrend([{...s,scores:{...s.scores,daily:0}}],cutoff));
  assert.throws(()=>validateAuctionTrend([{...s,metrics:s.metrics.slice(0,3)}],cutoff));
  assert.throws(()=>validateAuctionTrend([{...s,instruments:["SPY"]}],cutoff));
  assert.throws(()=>validateAuctionTrend([{...s,source:{...s.source,usage:"display permitted"}}],cutoff));
  assert.throws(()=>validateAuctionTrend([{...s,summary:"edited"}],cutoff));
  assert.throws(()=>validateAuctionTrend([{...s,series:[{date:day,value:77}]}],cutoff));
});
test("one same-day regular trend wins, no receipt can mint a source on another host",async t=>{
  const a=make(16);
  // This fixture is only used for selection. The original close validator
  // separately enforces its own session and settlement rules.
  const r=tltCloseSignal(day,[1],cutoff,digest);
  assert.throws(()=>validateAuctionTrend([r,a],cutoff));
  assert.equal(newestTltTrend(r,a),r);
  assert.equal(newestTltTrend(null,a),a);
  assert.equal(newestTltTrend(r,null),r);
  assert.equal(newestTltTrend({...r, series:[{date:"2026-12-10",value:1}]},a),a);
  const folder=await mkdtemp(join(tmpdir(),"tdc-private-auction-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await verifyTltAuctionOriginals(folder,[r],cutoff);
  await assert.rejects(()=>verifyTltAuctionOriginals(folder,[a],cutoff));
});
