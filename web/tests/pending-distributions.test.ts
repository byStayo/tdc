import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { pendingDistributions } from "../lib/consensus/pending-distributions.ts";
import { calendarReadAt, calendarExpiresAt, issuerSchedules, quarter } from "../lib/consensus/distribution-schedule.ts";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { pendingDistribution, startDistributionReview } from "../lib/consensus/private-distributions.ts";
import { newYorkDate } from "../lib/consensus/time.ts";
import type { PerformanceReport } from "../lib/consensus/performance-types.ts";
import type { HistoryEntry } from "../lib/consensus/types.ts";

const issue = (issuedAt:string) => ({ id:issuedAt.replace(/[:.]/g,"-"), issuedAt });
const before = issue("2026-12-14T13:00:00.000Z");
const morning = issue("2026-12-15T13:00:00.000Z");
const bell = issue("2026-12-15T14:30:00.000Z");
const at = "2026-12-15T21:00:00.000Z";
const target = (i:typeof before, instrument="IWM", horizon="weekly") => ({snapshotId:i.id,instrument,horizon});
const due = {due:1,future:0,calendarMissing:0};
const future = {...due, due:0, future:1};
const run = (targets:ReturnType<typeof target>[], counts=future) =>
  pendingDistributions([before,morning,bell], targets, morning.issuedAt, at, counts)!;

test("the opening, rather than the pay date, distinguishes a crossing from an ex-date start",()=>{
  const r=run([target(before),target(morning),target(morning,"IWM","daily"),target(bell)],{...due,future:3});
  const dec=r.rows.find(row=>row.fund==="IWM" && row.ex==="2026-12-15")!;
  assert.deepEqual([dec.open,dec.overdue,dec.starts,dec.pay],[1,0,2,"2026-12-18"]);
  assert.deepEqual(r.funds.find(f=>f.fund==="IWM"),
    {fund:"IWM",weekly:1,monthly:0,overdue:0,open:1,starts:2});
  assert.equal(dec.issuer,"iShares");
  assert.equal(r.rows.length,1);
});

test("multiple dates count a pending forecast once, and possible year-end payments stay separate",()=>{
  const nov=issue("2026-11-25T13:00:00.000Z");
  const items=[target(nov,"TLT","monthly"),target(morning,"IWM","monthly")];
  const r=pendingDistributions([nov,morning],items,morning.issuedAt,at,{...future,future:2})!;
  assert.deepEqual(r.rows.map(e=>[e.ex,e.fund,e.optional,e.open,e.starts]),[
    ["2026-12-01","TLT",false,1,0],["2026-12-15","IWM",false,0,1],["2026-12-18","TLT",false,1,0],
    ["2026-12-30","IWM",true,1,0]]);
  assert.equal(r.funds.reduce((n,f)=>n+f.monthly,0),1);
  assert.equal(r.funds.find(f=>f.fund==="IWM")!.open,0);
  assert.equal(r.funds.find(f=>f.fund==="TLT")!.open,1);
});

test("exposure ends at the exact last close, hides outside the source period and rejects unverified counts",()=>{
  const rows=[target(before,"SPY")];
  const report=(stamp:string)=>pendingDistributions([before],rows,before.issuedAt,stamp,
    stamp<"2026-12-18T21:00:00.000Z"?future:due);
  assert.equal(report("2026-12-18T20:59:59.999Z")!.rows[0].open,1);
  assert.equal(report("2026-12-18T21:00:00.000Z")!.rows[0].overdue,1);
  assert.equal(report(calendarExpiresAt),null);
  assert.equal(pendingDistributions([before],rows,"2026-12-14T12:14:31.999Z",at,due),null);
  assert.equal(pendingDistributions([before],undefined,calendarReadAt,at,due),null);
  assert.throws(()=>run(rows,due),/differ/);
  assert.throws(()=>run([...rows,...rows]),/target/);
  assert.throws(()=>run([target(before,"MARKET")]),/target/);
  assert.throws(()=>run([target(before,"TLT","intraday")]),/target/);
  assert.throws(()=>pendingDistributions([before,before],rows,calendarReadAt,at,future),/issue/);
  assert.throws(()=>pendingDistributions([morning],rows,calendarReadAt,at,future),/target/);
  assert.throws(()=>pendingDistributions([morning],rows,at,calendarReadAt,future),/clock/);
  assert.equal(quarter.length,14);
  assert.equal(new Set(quarter.map(row=>row.fund+row.ex)).size,quarter.length);
});

test("public dates and independent ETF session cuts agree for every pending target without using its outcome",()=>{
  const read=(path:string)=>JSON.parse(readFileSync(new URL("../"+path,import.meta.url),"utf8"));
  const ledger:PerformanceReport=read("lib/consensus/performance.json");
  const issues:HistoryEntry[]=read("public/consensus/index.json");
  const {cutoff}=read("lib/consensus/current.json");
  const asOf=ledger.generatedAt, pending=ledger.pending!;
  const review=startDistributionReview(asOf);
  if (!review || cutoff<calendarReadAt) return;
  const dates=exchangeSessions("2026-11-02","2027-03-31");
  let overdue=0,scheduled=0;
  const windows={daily:1,weekly:5,monthly:21};
  for(const entry of pending){
    const issued=issues.find(e=>e.id===entry.snapshotId)!.issuedAt;
    const day=newYorkDate(issued);
    const days=dates.filter(d=>d>=day && exchangeSession(d)!.openAt>issued)
      .slice(0,windows[entry.horizon as keyof typeof windows]);
    const elapsed=exchangeSession(days.at(-1)!)!.closeAt<=asOf;
    if (elapsed) overdue++;
    const fund=entry.instrument as (typeof review)[number]["fund"];
    pendingDistribution(review,fund,days,elapsed);
    if (review.some(e=>!e.optional && e.fund===fund && days[0]<e.ex && days.at(-1)!>=e.ex))scheduled++;
  }
  const report=pendingDistributions(issues,pending,cutoff,asOf,{due:overdue,future:pending.length-overdue,calendarMissing:0})!;
  assert.equal(report.funds.reduce((n,r)=>n+r.overdue+r.open,0),scheduled);
  assert.equal(report.funds.reduce((n,r)=>n+r.weekly+r.monthly,0),scheduled);
  for(const row of report.rows){
    const expected: (typeof review)[number] = review.find(e=>e.ex===row.ex && e.fund===row.fund)!;
    assert.deepEqual([row.open,row.overdue,row.pay],[expected.open,expected.overdue,expected.pay]);
    assert.ok(issuerSchedules[row.issuer].startsWith("https://"));
  }
  assert.doesNotMatch(JSON.stringify(report),/sha256|snapshotId|amount|volume|price|secret|\.consensus/i);
});
