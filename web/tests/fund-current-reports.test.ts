import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dailyPoint } from "../lib/consensus/daily-rule-features.ts";
import { directionalPanel } from "../lib/consensus/directional-panel.ts";
import { signalScore } from "../lib/consensus/engines/v2.ts";
import { buildDisclosureCounts, checkedDay, disclosureMethod, indexFile, type Cohort } from "../lib/consensus/fund-current-report-index.ts";
import { disclosureCountSignal, disclosureWindow, isDisclosureCount, replaceDisclosureCounts, validateDisclosureCounts } from "../lib/consensus/fund-current-reports.ts";
import { iwmIndexUrl } from "../lib/consensus/iwm-earnings-point.ts";
import { filingUrl } from "../lib/consensus/sec-filing-counts.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import type { Signal, Snapshot } from "../lib/consensus/types.ts";

const cutoff = "2026-12-15T12:40:00.000Z", open = "2026-12-15T14:30:00.000Z";
const indexAt = "2026-12-15T03:05:29.000Z", verifiedAt = "2026-12-15T10:00:00.000Z";
const day = "2026-12-14", days = disclosureWindow(cutoff)!.days;
const evidence = {fund: "IWM" as const, holdings: "2026-09-30", eligible: 28, weightBps: 807,
  older: 7, recent: 6, releasedAt: indexAt, verifiedAt, proof: "f".repeat(64)};
const s = disclosureCountSignal(evidence);

function row(cik: number, seq: number, formType = "8-K", dateFiled = "20261214") {
  return {cik: String(cik), companyName: "Example Inc", formType, dateFiled,
    fileName: "edgar/data/" + cik + "/0000000001-26-00000" + seq + ".txt"};
}
const entries = [row(1,1), row(1,2), row(2,1), row(2,1), row(3,3,"8-K/A"), row(4,4,"8-K","20261211")];
function pair(master = entries, index = entries) {
  const header = "Last Data Received: Dec 14, 2026\nCIK|Company Name|Form Type|Date Filed|File Name\n--------------\n";
  const bytes = header + master.map(f => [f.cik,f.companyName,f.formType,f.dateFiled,f.fileName].join("|")).join("\n");
  return {day, master: indexFile(filingUrl(day),Buffer.from(bytes),indexAt,verifiedAt),
    index: indexFile(iwmIndexUrl(day),Buffer.from(JSON.stringify(index)),indexAt,verifiedAt)};
}

test("two final EDGAR indexes must contain exactly the same original 8-Ks, including cofilers", () => {
  const item = pair(entries,[...entries,row(5,5,"EFFECT")]);
  assert.deepEqual([...checkedDay(item,day,cutoff).issuers],[1,2]);
  assert.throws(() => checkedDay(pair(entries,entries.slice(1)),day,cutoff), /conflicting/);
  assert.throws(() => checkedDay(pair(entries,[row(1,6),...entries.slice(1)]),day,cutoff), /conflicting/);
  assert.throws(() => checkedDay(pair([row(3,3,"8-K/A")],[row(3,3,"8-K/A")]),day,cutoff));
  assert.throws(() => checkedDay(pair(entries,[{...row(2,2),cik:"3"}]),day,cutoff));
  assert.throws(() => checkedDay(pair(entries,[row(2,2,"8-K","20261215")]),day,cutoff));
});

test("no stale, future, undated, incomplete or edited originals", () => {
  for (const change of [{receivedAt: open}, {modifiedAt: open}, {modifiedAt: "2026-12-15T02:59:59.999Z"},
    {sha256: "0".repeat(64)}, {url: iwmIndexUrl("2026-12-11")}, {original: ""}]) {
    const item = pair();
    Object.assign(item.index,change);
    assert.throws(() => checkedDay(item,day,cutoff));
  }
  assert.throws(() => checkedDay(pair(),days[8],cutoff));
});

test("exactly ten prior trading sessions through the last close, then expire at the next open", () => {
  assert.equal(days.length,10);
  assert.deepEqual([days[0],days[4],days[9]],["2026-12-01","2026-12-07",day]);
  assert.equal(disclosureWindow(open),null);
  assert.equal(disclosureWindow("2026-12-13T12:00:00.000Z"),null);
  const thanksgiving = disclosureWindow("2026-11-30T12:00:00.000Z")!.days;
  assert.equal(thanksgiving.at(-1),"2026-11-27");
  assert(!thanksgiving.includes("2026-11-26"));
  assert.throws(() => validateDisclosureCounts([s],cutoff,open));
  assert.throws(() => validateDisclosureCounts([s],cutoff,"2026-12-15T12:39:59.999Z"));
  assert.throws(() => validateDisclosureCounts([s],"2026-12-15T09:59:59.999Z",cutoff));
});

test("the same issuer counts once per block. Zero requires both full periods", () => {
  const roster: Cohort = {version: disclosureMethod, bundle: "d".repeat(64), proof: "e".repeat(64), lookupDate: "2026-12-15",
    verifiedAt, sources: 40, funds:[{fund:"QQQ", weightBps:5000, date:"2026-09-30", receipt:"c".repeat(64),
      companies: Array.from({length:20},(_,i)=>i+1)}]};
  const data = days.map((day,i)=>({day,proof:"c".repeat(64),releasedAt:indexAt,issuers:new Set(i<5 ? [1,2] : [31])}));
  const build = () => buildDisclosureCounts(roster,data,cutoff);
  assert.deepEqual(build().signals[0].series.map(row=>row.value),[2,0]);
  const original = build().proof;
  data[0].proof = "b".repeat(64);
  assert.notEqual(build().proof,original);
  data[6].issuers.add(1);
  data[7].issuers.add(1);
  assert.deepEqual(build().signals[0].series.map(row=>row.value),[2,1]);
  assert.throws(() => buildDisclosureCounts(roster,data.slice(1),cutoff));
  assert.throws(() => buildDisclosureCounts(roster,data.toReversed(),cutoff));
  for (const d of data) d.issuers = new Set([31]);
  assert.deepEqual(build().signals,[]);
  data[3].issuers.add(1);
  roster.funds[0].companies.pop();
  assert.deepEqual(build().signals,[]);
  roster.funds[0].companies.push(1);
  assert.throws(build);
});

test("sample age, eligibility, unit, scope, identifiers and votes are checked", () => {
  validateDisclosureCounts([s],cutoff,cutoff);
  validateSourceCitation(s.source.url);
  assert.deepEqual(s.series,[{date:"2026-12-07",value:7},{date:day,value:6}]);
  assert.match(s.limitation,/8\.07%/);
  assert.doesNotMatch(JSON.stringify(s),/CIK|companyName|CUSIP|ISIN|issuerCik/);
  assert.throws(() => validateDisclosureCounts([s,s],cutoff,cutoff));
  for (const change of [{recent:29},{older:0,recent:0},{older:-1},{eligible:19},{eligible:31},
    {weightBps:10001},{holdings:"2026-07-01"},{holdings:"2026-12-02"},{proof:"0".repeat(64)}])
    assert.throws(()=>disclosureCountSignal({...evidence,...change}));
  for (const change of [(v:Signal)=>{v.series[1].value++;},(v:Signal)=>{v.scores.daily=1;},
    (v:Signal)=>{v.instruments=["TLT"];}, (v:Signal)=>{v.metrics[0].unit="articles";},
    (v:Signal)=>{v.directionalInstruments=["IWM"];},(v:Signal)=>{v.source.sha256=null;}]) {
    const v=structuredClone(s);
    change(v);
    assert.throws(()=>validateDisclosureCounts([v],cutoff,cutoff));
  }
  for (const h of ["daily","weekly","monthly"] as const) assert.equal(signalScore(s,"IWM",h),null);
});

test("a missing article sample can display filing activity only. No tone observation, vote or carry", () => {
  const snap: Snapshot = JSON.parse(readFileSync(new URL("../public/consensus/2026-12-14T13-27-52-107Z.json",import.meta.url),"utf8"));
  const tone = snap.signals.find(x=>x.id==="etf-news-tone-iwm")!;
  const report = disclosureCountSignal({...evidence,verifiedAt:"2026-12-14T10:00:00.000Z",releasedAt:"2026-12-12T03:10:00.000Z"});
  const read = (v: Snapshot) => directionalPanel(v,"IWM").find(row=>row.id==="news")!;
  const before = directionalPanel(snap,"IWM").filter(r=>r.kind==="issued");
  const both = replaceDisclosureCounts(snap,[report]);
  assert(tone);
  assert.equal(read(both).rule,"fund-news-tone");
  both.signals=both.signals.filter(x=>x.id!==tone.id);
  assert.equal(read(both).rule,"fund-current-reports");
  assert.equal(read(both).score,-1);
  assert.equal(dailyPoint(both,"fund-tone","IWM","2026-12-14"),null);
  assert.equal(dailyPoint(both,"market-tone","MARKET","2026-12-14"),null);
  assert.deepEqual(directionalPanel(both,"IWM").filter(r=>r.kind==="issued"),before);
  assert(!directionalPanel(both,"TLT").some(r=>r.rule==="fund-current-reports"));
  assert(!directionalPanel(both,"IWM","2026-12-15T14:30:00.000Z").some(r=>r.rule==="fund-current-reports"));
  const same = replaceDisclosureCounts(both,[{...report}]);
  assert.equal(same.signals.filter(isDisclosureCount).length,1);
  assert.equal(read(replaceDisclosureCounts(same,[])).score,null);
  assert.throws(()=>replaceDisclosureCounts(snap,[tone]));
});
