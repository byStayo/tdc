import test from "node:test";
import assert from "node:assert/strict";
import {earlierChart,monthDates,monthlyPath,comparePath,resetReturns} from "../lib/consensus/etfiq-return-review.ts";
import {computedNotice,leverageMethod,returnFeed,projectMonth,prepareReturnCheck,checkMonthReceipt,type ReturnReceipt} from "../lib/consensus/etfiq-return-source.ts";
import {etfiqLicenseSha,pairPolicy,rulesHash} from "../lib/consensus/paired-flow-source.ts";
import {exchangeSessions} from "../lib/consensus/exchange-calendar.ts";
import {nativeResult,renderNativeMonth} from "../lib/consensus/native-return-review.ts";
import {renderReturnReview} from "../lib/consensus/private-return-review.ts";
import {digest} from "../lib/consensus/history.ts";
const through="2026-12-14", from="2026-11-13";
function source(){
  return {
    asOf:through,
    cite:{as_of:through,publisher:"ETFIQ",page:"https://etfiq.com/leverage/",methodology:leverageMethod,class:"mixed",
      license:pairPolicy.license,license_text:computedNotice,etfiq_fields:["windows"],vendor_fields:["price"],issuer_fields:["under"]},
    funds:pairPolicy.pairs.flatMap(p=>[p.long,p.inverse].map((q,j)=>({
      ticker:q.ticker,seriesId:q.series,issuer:"ProShares",direction:j?"inverse":"long",factor:j?-2:2,under:p.fund,
      group:p.fund+(j?"|-2":"|+2"),wrapper:"fund",quoted:"exchange",asOf:through,
      price:9000,lastDistribution:"retained in vendor source only",
      windows:{"1M":{from,to:through,days:30,statedRaw:j?-2:2,bench:1,ideal:j?-2.5:1.7,total:77}}
    })))
  };
}
function projection(d=source()){return projectMonth(JSON.stringify(d),through);}
test("Only the computed month and two daily-reset results survive a mixed source",()=>{
  const v=projection();
  assert.equal(v.rows.length,5);
  assert.deepEqual(v.rows[4],{fund:"TLT",benchmark:1,long:1.7,inverse:-2.5});
  assert.doesNotMatch(JSON.stringify(v),/price|lastDistribution|9000|total|77|ProShares|SDS|statedRaw|license/);
});
test("A licence change, late date or wrong series cannot borrow the other leg's evidence",()=>{
  const cases:((d:ReturnType<typeof source>)=>void)[]=[
    d=>d.cite.etfiq_fields=[],d=>d.cite.vendor_fields.push("windows"),d=>d.cite.issuer_fields.push("windows"),
    d=>d.cite.license_text+=" revised",d=>d.cite.as_of=from,d=>d.asOf=from,d=>d.funds[6].asOf=from,
    d=>d.funds[9].under="SPY",d=>d.funds[2].seriesId=d.funds[1].seriesId,d=>d.funds[3].factor=2,
    d=>d.funds[0].windows["1M"].from="2026-11-16",d=>d.funds[0].windows["1M"].to="2026-12-11",
    d=>d.funds[0].windows["1M"].statedRaw=2.01,d=>d.funds[0].windows["1M"].ideal=Number.NaN,
    d=>{d.funds[8].windows["1M"].bench=2;d.funds[8].windows["1M"].statedRaw=4;},
    d=>d.funds.push(d.funds[1]),d=>d.funds.splice(1,1)
  ];
  for(const edit of cases){const d=source();edit(d);assert.throws(()=>projection(d));}
});

test("A receipt is bound to the exact session, terms, method and SEC identities",()=>{
  const at="2026-12-15T08:05:00.000Z",issuers="a".repeat(64);
  const sample={method:"etfiq-reset-check-v1",rules:rulesHash,issuers,license:etfiqLicenseSha,
    sources:[pairPolicy.license,leverageMethod,returnFeed].map(url=>({url,at,sha256:"b".repeat(64)})),
    series:projection()};
  const seal=(data:ReturnReceipt["data"])=>({data,sha256:digest(data)});
  assert.equal(checkMonthReceipt(seal(sample),through,at,issuers).sha256,digest(sample));
  assert.throws(()=>checkMonthReceipt(seal(sample),through,at,"c".repeat(64)));
  assert.throws(()=>checkMonthReceipt(seal(sample),through,"2026-12-15T08:04:59.999Z",issuers));
  const stale=seal(sample);
  stale.data.series.rows[0].benchmark=0;
  assert.throws(()=>checkMonthReceipt(stale,through,at,issuers));
  for(const edit of [
    (d:typeof sample)=>d.sources[1].url=returnFeed,(d:typeof sample)=>d.sources[0].at="2026-12-14T22:00:00.000Z",
    (d:typeof sample)=>d.sources[0].at="2026-12-15T08:02:59.500Z",
    (d:typeof sample)=>d.sources[2].at="2026-12-15T21:00:00.000Z",
    (d:typeof sample)=>d.series.rows.reverse(),(d:typeof sample)=>d.license="a".repeat(64)
  ]){
    const d=structuredClone(sample);edit(d);
    assert.throws(()=>checkMonthReceipt(seal(d),through,"2026-12-16T00:00:00.000Z",issuers));
  }
});
function chart(day:string){
  const dates=exchangeSessions("2026-10-01",day).slice(-21);
  return {raw:dates.map(session=>({session,open:100,close:100,high:110,low:90,trade_count:1,volume:1})),
    cash:[{session:"2026-12-01",amount:1}]};
}
test("The 30-day boundary accounts for weekends, holidays, short days and year end",()=>{
  const days=monthDates(through);
  assert.equal(days.length,21);
  assert.equal(days[0],from);
  assert.equal(earlierChart(days),null);
  assert.ok(days.includes("2026-11-27")&&!days.includes("2026-11-26"));
  assert.throws(()=>monthDates("2026-11-26"));
  const part=monthlyPath("2027-01-04",chart("2027-01-04"))!;
  assert.equal(part.raw.length,20);
  assert.equal(part.raw[0].session,"2026-12-04");
  assert.equal(part.cash.length,0);
});
test("Check every shared price and cash record before extending the month",()=>{
  const end="2026-12-15",current=chart(end),prior=chart(through);
  assert.equal(earlierChart(monthDates(end)),through);
  assert.equal(monthlyPath(end,current),null);
  assert.equal(monthlyPath(end,current,prior)!.raw.length,22);
  for(const edit of [
    (c:typeof prior)=>c.raw[7].open+=0.01,(c:typeof prior)=>c.raw[2].close-=0.01,
    (c:typeof prior)=>c.raw.splice(2,1),(c:typeof prior)=>c.cash[0].amount+=0.000001,
    (c:typeof prior)=>c.cash.splice(0),(c:typeof prior)=>c.cash.push(c.cash[0]),
    (c:typeof prior)=>c.cash[0].session="2026-11-26"
  ]){
    const c=structuredClone(prior);edit(c);assert.throws(()=>monthlyPath(end,current,c));
  }
  assert.throws(()=>monthlyPath(through,prior,prior));
  assert.throws(()=>monthlyPath(end,current,chart("2026-12-11")));
});
test("Cash is reinvested after entry including on exit, ignoring events outside the exact period",()=>{
  const data=chart(through);
  data.cash.push({session:from,amount:2},{session:through,amount:3},{session:"2026-12-15",amount:4});
  const result=monthlyPath(through,data)!;
  assert.deepEqual(result.cash.map(v=>v.session),["2026-12-01",through]);
  assert.ok(Math.abs(result.adjusted[0].close-96.03)<1e-10);
  const test=comparePath({fund:"DIA",...resetReturns(result.adjusted)},result);
  assert.equal(test.all,true);
  assert.deepEqual(test.sameSign,[true,true,true]);
  assert.equal(test.cashNearer,true);
  assert.equal(test.cashChangesMatch,true);
  assert.ok(test.withoutCashBp.every(x=>x>100));
  assert.equal(test.sameRounded,true);
});
test("A round trip can cost both reset portfolios despite a flat benchmark",()=>{
  const r=resetReturns([{close:100},{close:110},{close:100}]);
  assert.equal(r.benchmark,0);
  assert.ok(Math.abs(r.long-100*(1.2*(1-2/11)-1))<1e-11);
  assert.ok(Math.abs(r.inverse-100*(0.8*(1+2/11)-1))<1e-11);
  assert.ok(r.long<0&&r.inverse<0);
  assert.throws(()=>resetReturns([{close:100},{close:150}]));
});
test("One failed reset counts even if the fund itself agrees to display precision",()=>{
  const path=monthlyPath(through,chart(through))!;
  const row={fund:"SPY" as const,...resetReturns(path.adjusted)};
  const report=comparePath({...row,benchmark:row.benchmark+0.000049,long:row.long+0.00005},path);
  assert.equal(report.sameRounded,true);
  assert.deepEqual(report.matched,[true,false,true]);
  assert.equal(report.all,false);
});
test("The owner panel keeps both gaps and missing dates visible without input prices",()=>{
  const series=projection();
  const base=monthlyPath(through,chart(through))!;
  const checks=series.rows.map((r,i)=>i===4?{fund:r.fund,missing:"latest chart" as const}:
    {...comparePath(r,base),charts:["private-hash"]});
  const html=renderReturnReview({checks,reviewed:4,matched:0,reference:"private-hash",at:"2026-12-15T08:00:00.000Z",
    from,through,provider:"ETFIQ (etfiq.com)"});
  assert.match(html,/4 of 5 price histories checked/);
  assert.match(html,/Waiting for latest chart/);
  assert.match(html,/ETFIQ \(etfiq.com\)/);
  assert.doesNotMatch(html,/private-hash|9000|2026-12-15T08/);
  assert.equal((html.match(/<th scope="row">/g)||[]).length,10);
  assert.equal(renderReturnReview(null),"");
  assert.match(renderReturnReview("review"),/original ETFIQ delivery/);
});
test("Second source withholds a conflict without exposing any prices or switching funds",()=>{
  const receipt=()=>({method:"private-split-cash-month-v1",reference:"private-seal",through,missing:[],
    checks:["SPY","QQQ","IWM","DIA","TLT"].map(fund=>fund==="QQQ"?
      {fund,conflicts:[{day:"2026-11-27",field:"close"}]}:
      {fund,exDates:[],errorBp:[0,0,0],withoutCashBp:[0,0,0],matched:[true,true,true],sameSign:[true,true,true],
        sameRounded:true,cashNearer:null,unusedPrice:999.9555})});
  const read=(o:unknown)=>nativeResult(JSON.stringify(o),through,"private-seal");
  const checked=read(receipt()), html=renderNativeMonth(checked);
  assert.equal(checked.checks.length,5);
  assert.match(html,/4 of 5 funds compared/);
  assert.match(html,/2026-11-27 close/);
  assert.doesNotMatch(JSON.stringify(checked)+html,/999\.9555|private-seal/);
  const duplicate=receipt();
  duplicate.checks[2]=duplicate.checks[1];
  assert.throws(()=>read(duplicate));
  const bad=receipt();
  bad.checks[1].conflicts![0].field="<bad>";
  assert.throws(()=>read(bad));
  const invalid=receipt();
  invalid.checks[2].matched![0]=false;
  assert.throws(()=>read(invalid));
  const absent={...receipt(),checks:[],missing:[through]};
  assert.match(renderNativeMonth(read(absent)),/saved closing inputs/);
  assert.throws(()=>read({...absent,missing:["2026-11-26"]}));
  assert.throws(()=>read({...receipt(),reference:"changed"}));
});
test("Daily preparation does not fetch or create an empty comparison on a missed delivery",async()=>{
  assert.equal((await prepareReturnCheck("/absent",null)).status,"awaiting_verified_charts");
});
