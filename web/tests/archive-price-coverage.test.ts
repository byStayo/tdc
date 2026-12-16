import assert from "node:assert/strict";
import test from "node:test";
import { digest } from "../lib/consensus/history.ts";
import { archivePriceSummary } from "../lib/consensus/private-archive-price-status.ts";
import { archivePriceCoverage } from "../lib/consensus/archive-price-coverage.ts";
import { exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { comparePrivatePriceTapes } from "../lib/consensus/december-price-review.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";

const days=exchangeSessions("2026-11-03","2026-12-11");
const tape=()=>{
  const raw=days.map((session,i)=>({session,open:100+i*.01,close:100.5+i*.01}));
  return {raw,splits:structuredClone(raw)};
};
const issue=(date:string)=>({issuedAt:date,id:date.replace(/[:.]/g,"-"),engineVersion:"consensus-rules-1.0.0"});
const history=["2026-11-03T06:00:00.000Z","2026-11-03T14:29:59.999Z",
  "2026-11-03T14:30:00.000Z","2026-11-27T14:00:00.000Z","2026-12-10T14:30:00.000Z",
  "2026-12-12T12:00:00.000Z"].map(issue);
const approved=[{instrument:"TLT",horizon:"daily",snapshotId:history[0].id,engineVersion:history[0].engineVersion}];
const feeds=()=>RANGE_FUNDS.map(fund=>comparePrivatePriceTapes(fund,days,tape(),tape(),[]));

test("count each as-issued window, preserve next-open selection and bound every horizon",()=>{
  const r=archivePriceCoverage(history,approved,days,feeds());
  assert.equal(r.rows.length,15);
  assert.deepEqual(r.totals,{elapsed:60,open:30,settled:1,agree:60,within:60,unresolvedWithin:59,
    unresolvedAuction:25,distinct:45,distinctWithin:45});
  const tlt=r.rows.find(r=>r.fund==="TLT" && r.horizon==="daily")!;
  assert.equal(tlt.targets.approved,1);
  assert.equal(tlt.distinct.approved,0);
  assert.equal(tlt.targets.elapsed,5);
  assert.equal(tlt.distinct.elapsed,4);
  assert.equal(r.training,false);
  assert.equal(r.settlementsAdded,0);
  assert.doesNotMatch(JSON.stringify(r),/"(entry|exit|returnPct|outcome|up|down|price|accuracy|score|probability|author)"/);
});

test("a split discrepancy invalidates every affected price window even on matching directions",()=>{
  const source=feeds(),sample=tape();
  sample.splits[0].open*=2;
  source[2]=comparePrivatePriceTapes("IWM",days,sample,tape(),[]);
  const r=archivePriceCoverage(history,approved,days,source);
  assert.equal(r.totals.within,54);
  assert.equal(r.totals.agree,60);
  assert.equal(r.totals.distinctWithin,42);
  assert.ok(r.rows.filter(x=>x.fund==="IWM").every(x=>x.targets.unresolved-x.targets.unresolvedWithin===2));
});

test("cash is applied from the following ex-date and both prior-close bases must agree",()=>{
  const a=tape(),b=tape();
  const ex=days.indexOf("2026-12-01"),prior=ex-1;
  b.raw[prior].close+=.08;
  b.splits[prior].close+=.08;
  const r=comparePrivatePriceTapes("TLT",days,a,b,[{session:days[ex],amount:.15}]);
  assert.equal(r.cashChecks[0].verified,false);
  assert.deepEqual(r.exceptions[0].disagreement,["ex_date_basis"]);
  assert.ok(r.weekly.exceptions.some(w=>w.from<days[ex] && w.through>=days[ex] && !w.cashBasis));
  assert.ok(!r.weekly.exceptions.some(w=>w.from>days[ex]));
});

test("fail closed on duplicate identities, future approvals, unknown editions and partial calendars",()=>{
  const feedsGood=feeds();
  for (const patch of [{engineVersion:"consensus-rules-2.1.1"},{snapshotId:history.at(-1)!.id},
    {snapshotId:"2026-11-03T06-02-00-000Z"},{entry:10}])
    assert.throws(()=>archivePriceCoverage(history,[{...approved[0],...patch}],days,feedsGood));
  assert.throws(()=>archivePriceCoverage(history,[...approved,...approved],days,feedsGood));
  assert.throws(()=>archivePriceCoverage(history.slice().reverse(),approved,days,feedsGood));
  assert.throws(()=>archivePriceCoverage(history,approved,days,feedsGood.slice(1)));
  const partial=days.filter(d=>d!=="2026-11-27");
  assert.throws(()=>archivePriceCoverage(history,approved,partial,feedsGood));
  assert.throws(()=>comparePrivatePriceTapes("TLT",partial,tape(),tape(),[]));
});

test("project only the independently checked aggregate, reject damaged or impossible rows",()=>{
  const coverage=archivePriceCoverage(history,approved,days,feeds());
  const record={method:"archive-regular-price-review-v1",coverage,privateInput:"test-only"};
  const at="2026-12-13T03:00:00.000Z",stamp=()=>({sha256:digest(record),checkedAt:at});
  const valid=stamp();
  const summary=archivePriceSummary(record,valid,at);
  assert.equal(summary.cells.length,15);
  assert.equal(summary.totals.elapsed,60);
  assert.doesNotMatch(JSON.stringify(summary),/test-only|privateInput|latest|sha256/);
  assert.throws(()=>archivePriceSummary(record,valid,"2026-12-12T23:00:00.000Z"));
  coverage.rows[0].targets.approved+=100;
  assert.throws(()=>archivePriceSummary(record,valid,at));
  assert.throws(()=>archivePriceSummary(record,stamp(),at));
});
