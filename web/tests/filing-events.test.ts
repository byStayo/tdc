import test from "node:test";
import assert from "node:assert/strict";
import {mkdir,mkdtemp,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {digest,indexFile} from "../lib/consensus/fund-current-report-index.ts";
import type {DisclosureBundle} from "../lib/consensus/fund-current-report-source.ts";
import {disclosureCountSignal,disclosureWindow} from "../lib/consensus/fund-current-reports.ts";
import {filingAggregates,filingUrl,checkFilingData,validateFilingEvents,type FilingDetails}
  from "../lib/consensus/filing-events.ts";
import {parseFilingPage,readFilingEvents,selectedReports} from "../lib/consensus/filing-event-source.ts";
import {renderFilingEvents} from "../lib/consensus/private-filing-events.ts";

const verifiedAt="2026-12-15T10:00:00.000Z",cutoff="2026-12-15T12:30:00.000Z",filed="2026-12-14";
const days=disclosureWindow(cutoff)!.days,proof="2".repeat(64);
const signals=(["SPY","IWM"] as const).map(fund=>disclosureCountSignal({fund,verifiedAt,proof,holdings:"2026-09-30",
  eligible:25,weightBps:2000,releasedAt:"2026-12-15T03:02:03.000Z",older:0,recent:1}));
const accession="0000022123-26-000001",cik=311;
const url=filingUrl(cik,accession);
const listing={cik,day:filed,company:"A & B Co.",accession};
const selected={...listing,funds:["SPY","IWM"] as ("SPY"|"IWM")[]};
const field=(key:string,value:string)=>`<div class="infoHead">${key}</div><div class="info">${value}</div>`;
const original=`<title>EDGAR Filing Documents for ${accession}</title><strong>Form 8-K</strong>
<a href="/cgi-bin/browse-edgar?CIK=0000000311&amp;action=getcompany">0000000311</a>
${field("Filing Date",filed)}${field("Accepted","2026-12-14 16:10:01")}${field("Period of Report","2026-12-11")}
${field("Items","Item 5.02: Appointments<br />Item 9.01: Exhibits<br />")}`;
const page=(text:string)=>indexFile(url,Buffer.from(text),"2026-12-14T21:10:02.000Z",verifiedAt);
const details=():FilingDetails=>({method:"edgar-items-v1",comparison:proof,verifiedAt,proof:digest(original),
  reports:[parseFilingPage(page(original),selected,cutoff)]});
function bundle(){
  return {signals,proof,verifiedAt,checked:days.map(day=>({day,reports:day===filed?[listing]:[]})),
    cohort:{funds:signals.map(s=>({fund:s.instruments[0],companies:[cik]}))}} as unknown as DisclosureBundle;
}

test("reconcile item numbers, independent filing and event dates, New York acceptance and exact identity",()=>{
  const [r]=details().reports;
  assert.equal(r.acceptedAt,"2026-12-14T21:10:01.000Z");
  assert.equal(r.event,"2026-12-11");
  assert.deepEqual(r.items,["5.02","9.01"]);
  for(const invalid of [original.replace(accession,"0000022123-26-000002"),original.replace("Form 8-K","Form 8-K/A"),
    original.replace("0311","0312"),original.replace(filed,"2026-12-11"),original.replace("12-11","12-16"),
    original.replace("16:10:01","16:11:01"),original.replace("5.02","9.01"),original.replace("9.01","9.02"),
    original.replace("Item 5.02","Other Item 5.02"),original+field("Filing Date",filed)])
    assert.throws(()=>parseFilingPage(page(invalid),selected,cutoff));
  assert.throws(()=>parseFilingPage({...page(original),receivedAt:"2026-12-16T11:00:00.000Z"},selected,cutoff));
  assert.throws(()=>filingUrl(cik,accession+"/../"));
});

test("one original, two eligible funds, no names or links in the public projection",()=>{
  const d=details();
  checkFilingData(d,signals,cutoff,days);
  const p=filingAggregates(d,signals);
  validateFilingEvents(p,signals,cutoff,cutoff);
  assert.doesNotMatch(JSON.stringify(p),/"0000022123-26-000001"|A & B|company|"event"|accession|cik|filed|acceptedAt|https|url/i);
  assert.equal(p.groups.length,2);
  assert.deepEqual(p.groups[0].recent,{total:1,earlierEvent:1,subjects:[{code:"5.02",count:1},{code:"9.01",count:1}]});
  assert.equal(p.groups[1].older.total,0);
  const html=renderFilingEvents({panel:d,days,funds:["SPY","IWM"],late:true});
  assert.match(html,/A &amp; B Co\./);
  assert.equal(html.split(url).length-1,2);
  assert.match(html,/followed the edition cutoff/);
  assert.throws(()=>validateFilingEvents(p,signals,cutoff,"2026-12-15T14:30:00.000Z"));
  assert.throws(()=>validateFilingEvents({...p,verifiedAt:"2026-12-15T12:31:00.000Z"},signals,cutoff,cutoff));
  assert.throws(()=>validateFilingEvents(Object.assign({},p,{reports:d.reports}),signals,cutoff,cutoff));
  assert.throws(()=>validateFilingEvents(p,signals.slice(0,1),cutoff,cutoff));
  p.groups[0].recent.subjects[1].count++;
  assert.throws(()=>validateFilingEvents(p,signals,cutoff,cutoff));
});

test("replay excludes duplicate filings, hidden fields, changed counts and incomplete records",()=>{
  for(const mutate of [(p:FilingDetails)=>p.reports.push(p.reports[0]),
    (p:FilingDetails)=>p.reports[0].funds.pop(),(p:FilingDetails)=>p.reports[0].items.push("5.02"),
    (p:FilingDetails)=>p.reports[0].name="<p>",(p:FilingDetails)=>p.reports[0].filed="2026-12-01",
    (p:FilingDetails)=>Object.assign(p.reports[0],{headline:"unverified"})]){
    const p=details();
    mutate(p);
    assert.throws(()=>checkFilingData(p,signals,cutoff,days));
  }
  const b=bundle();
  assert.deepEqual(selectedReports(b),[selected]);
  b.checked[9].reports!.push(listing);
  assert.throws(()=>selectedReports(b));
});

test("private receipt is reused, owner-only, and cannot be edited or replayed before capture",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-topics-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:["Date"],now:Date.parse(cutoff)});
  const b=bundle(), dir=join(root,".consensus/private-issuer-updates/v1/filing-items-v1");
  await mkdir(dir,{recursive:true,mode:0o700});
  const path=join(dir,digest(url)+".json");
  await assert.rejects(readFilingEvents(root,b,cutoff));
  await writeFile(path,JSON.stringify(page(original)),{mode:0o600});
  const p=await readFilingEvents(root,b,cutoff);
  assert.deepEqual(p,await readFilingEvents(root,b,cutoff,async()=>assert.fail("duplicate call")));
  await assert.rejects(readFilingEvents(root,b,"2026-12-15T09:59:59.999Z"));
  await writeFile(path,JSON.stringify({...page(original),sha256:proof}));
  await assert.rejects(readFilingEvents(root,b,cutoff));
});
