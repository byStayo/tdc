import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { iwmEarningsDailyInput, iwmEarningsId, iwmEarningsSignal, iwmEarningsWindow, iwmIndexUrl } from "../lib/consensus/iwm-earnings-point.ts";
import { loadIwmEarnings, prepareIwmEarnings, verifyIwmEarningsOriginals } from "../lib/consensus/iwm-earnings-source.ts";
import { iwmStatementInput, iwmStatementSignal } from "../lib/consensus/iwm-statement-point.ts";
import { renderListedReports } from "../lib/consensus/private-study-board.ts";
import { iwmStatementStatus, loadIwmStatements, prepareIwmStatements, verifyIwmStatements } from "../lib/consensus/iwm-statement-source.ts";
import type { Signal, Snapshot } from "../lib/consensus/types.ts";

const cutoff = "2026-12-13T11:45:00.000Z", prior = "2026-12-11", open = "2026-12-14T14:30:00.000Z";
const released = "2026-12-12T03:07:17.000Z";
function edition(signals: Signal[], at = cutoff): Snapshot {
  return {id: "fixture", schemaVersion: 1, engineVersion: "2.0", origin: "prospective", signals, cutoff: at,
    issuedAt: at, catalysts: [], collectionErrors: [], sourcesAttempted: signals.length};
}
function signal(higher = 5, lower = 2, unchanged = 1) {
  return iwmEarningsSignal({date: prior, holdingsDate: "2026-09-30", higher, lower, unchanged,
    candidates: 28, screened: 24, weight: 0.45285, indexAt: released, receivedAt: cutoff},
    createHash("sha256").update("synthetic").digest("hex"));
}
const point = (rows: Signal[]) => iwmEarningsDailyInput(edition(rows), prior, open);

test("IWM uses issuer count breadth once, with zero only for a measured tie", () => {
  const s = signal();
  assert.deepEqual(point([s]), {anchor: iwmEarningsId, inputs: [iwmEarningsId],
    sourceDate: prior, observedThrough: cutoff, candidate: 1});
  assert.equal(point([signal(2,7)])?.candidate, -1);
  assert.equal(point([signal(4,4)])?.candidate, 0);
  assert.equal(point([signal(0,0)])?.candidate, 0);
  assert.throws(() => signal(0,0,0));
  assert.throws(() => signal(0,25));
  assert.deepEqual(s.scores, {daily: null, weekly: null, monthly: null});
  assert.deepEqual(s.directionalInstruments, []);
});

test("no late, historical, duplicate, stale, unscoped or inconsistent inputs", () => {
  const s = signal();
  assert.equal(point([]), null);
  assert.equal(point([s,s]), null);
  assert.equal(iwmEarningsDailyInput({...edition([s]), issuedAt: open}, prior, open), null);
  assert.equal(iwmEarningsDailyInput(edition([s]), prior, "2026-12-15T14:30:00.000Z"), null);
  assert.equal(iwmEarningsDailyInput(edition([s]), "2026-12-10", open), null);
  assert.equal(iwmEarningsWindow("2026-12-12T02:59:59.999Z"), null);
  assert.equal(iwmEarningsWindow("2026-11-27T13:00:00.000Z"), null);
  assert.equal(iwmEarningsWindow("2026-11-30T13:00:00.000Z"), null);
  assert.equal(iwmEarningsWindow(open), null);
  assert.equal(iwmEarningsWindow("2026-03-09T12:30:00.000Z")?.target.openAt, "2026-03-09T13:30:00.000Z");
  for (const mutate of [
    (r: Signal) => r.metrics[0].value++,
    (r: Signal) => r.metrics[3].value = 1,
    (r: Signal) => r.metrics[5].date = "2026-06-30",
    (r: Signal) => r.metrics[2].value = -1,
    (r: Signal) => r.series[0].value = 0,
    (r: Signal) => r.source.releasedAt = "2026-12-12T02:59:59.999Z",
    (r: Signal) => r.source.retrievedAt = "2026-12-14T14:29:59.999Z",
    (r: Signal) => r.source.sha256 = "0".repeat(64),
    (r: Signal) => r.source.url = iwmIndexUrl("2026-12-10"),
    (r: Signal) => r.status = "stale",
    (r: Signal) => r.instruments.push("SPY"),
    (r: Signal) => r.scores.daily = 1,
  ]) {
    const row = structuredClone(s);
    mutate(row);
    assert.equal(point([row]), null);
  }
});

const acc = "0000000123-26-000001", issuer = "0001100663";
const base = "https://www.sec.gov/Archives/edgar/data/";
const portfolio = base + "1100663/" + acc.replaceAll("-","") + "/";
const tag = (key: string, value: string) => "<" + key + ">" + value + "</" + key + ">";
const cusip = (i: number) => String(100000000 + i);
const name = (i: number) => "Example " + i + " Inc.";
function fundXML() {
  const holdings = Array.from({length: 1500}, (_, i) =>
    "<invstOrSec><name>" + name(i) + "</name><lei>N/A</lei><cusip>" + cusip(i) + "</cusip>" +
    '<identifiers><isin value="US' + cusip(i) + '8"/></identifiers><assetCat>EC</assetCat>' +
    "<payoffProfile>Long</payoffProfile><pctVal>0.0666</pctVal></invstOrSec>").join("");
  return '<edgarSubmission xmlns="http://www.sec.gov/edgar/nport">' +
    "<headerData><submissionType>NPORT-P</submissionType><isConfidential>false</isConfidential>" +
    "<filerInfo><filer><issuerCredentials><cik>" + issuer + "</cik></issuerCredentials></filer>" +
    "<seriesClassInfo><seriesId>S000004344</seriesId><classId>C000012074</classId></seriesClassInfo>" +
    "</filerInfo></headerData><formData><genInfo><regCik>" + issuer + "</regCik>" +
    "<seriesLei>549300O80OAR5VTWR172</seriesLei><seriesId>S000004344</seriesId><regFileNumber>811-09729</regFileNumber>" +
    "<repPdDate>2026-09-30</repPdDate><repPdEnd>2026-12-31</repPdEnd></genInfo><fundInfo>" +
    [1,2,3].map(n => '<mon' + n + 'Flow sales="1" redemption="1" reinvestment="0"/>').join("") +
    "</fundInfo><invstOrSecs>" + holdings + "</invstOrSecs></formData></edgarSubmission>";
}

function inputs() {
  const files = new Map<string,string>();
  const catalogue = (cik: string, recent: object) => files.set(
    "https://data.sec.gov/submissions/CIK" + cik + ".json", JSON.stringify({cik, filings: {recent}}));
  catalogue(issuer, {form: ["NPORT-P"], accessionNumber: [acc], reportDate: ["2026-09-30"],
    acceptanceDateTime: ["2026-11-27T18:42:54.000Z"], filingDate: ["2026-11-27"]});
  const link = (url: string) => '<a href="' + new URL(url).pathname + '">Document</a>';
  files.set("https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=S000004344&type=NPORT-P&owner=exclude&count=40",
    "<tr><td>NPORT-P</td><td>" + link(portfolio + acc + "-index.htm") + "</td><td></td><td>2026-11-27</td></tr>");
  files.set(portfolio + acc + "-index.htm", "Form NPORT-P - Monthly Portfolio SEC Accession No. " + acc +
    " Filing Date 2026-11-27 Accepted 2026-11-27 13:42:54 Documents 1 Period of Report 2026-09-30 " +
    link(portfolio + "primary_doc.xml"));
  files.set(portfolio + "primary_doc.xml", fundXML());
  const rows: object[] = [];
  // A valid improving loss. A 14-week quarter. A previous-day release. A
  // name collision with the wrong class. A pre-open release. Duplicate facts.
  // A second Item 2.02. Then a missing original and an amended statutory form.
  // Missing XBRL facts. A second reporter using X01. An ambiguous multi-class schedule.
  for (let i = 0; i < 12; i++) {
    const cik = String(1000 + i), full = cik.padStart(10,"0");
    const [report, release, owner, extra] = [1,2,3,4].map(n => full + "-26-00000" + n);
    const add = (formType: string, id: string) => rows.push({cik, formType, companyName: name(i).toUpperCase(),
      dateFiled: "20261211", fileName: "edgar/data/" + cik + "/" + id + ".txt"});
    add("10-Q", report);
    if (i !== 7) add("8-K", release);
    if (i === 8) add("10-Q/A", extra);
    if (i === 7 || i === 8) continue;
    const r = {
      form: ["10-Q","8-K","SCHEDULE 13G/A"], accessionNumber: [report,release,owner],
      reportDate: ["2026-10-31",i === 2 ? "2026-12-10" : prior,""],
      filingDate: [prior, prior, "2026-11-16"],
      acceptanceDateTime: ["2026-12-11T21:35:00.000Z",i === 4 ? "2026-12-11T12:00:00.000Z" : "2026-12-11T21:33:00.000Z",
        "2026-11-16T20:00:00.000Z"],
      items: ["","2.02,9.01",""], primaryDocument: ["10q.htm","results.htm","xslSCHEDULE_13G_X02/primary_doc.xml"],
    };
    if (i === 6) {
      add("8-K", extra);
      for (const key of Object.keys(r) as (keyof typeof r)[]) r[key].push(key === "accessionNumber" ? extra : r[key][1]);
    }
    if (i === 10) r.primaryDocument[2] = "xslSCHEDULE_13G_X01/primary_doc.xml";
    catalogue(full, r);
    if ([2,4,6].includes(i)) continue;
    const matched = tag("issuerCusipNumber",cusip(i === 3 ? 0 : i));
    const field = i === 10 ? tag("issuerCusip",cusip(i)) :
      tag("issuerCusips", matched + (i === 11 ? tag("issuerCusipNumber",cusip(0)) : ""));
    files.set(base + cik + "/" + owner.replaceAll("-","") + "/primary_doc.xml",
      '<edgarSubmission xmlns="http://www.sec.gov/edgar/schedule13g">' +
      tag("headerData",tag("submissionType", "SCHEDULE 13G/A")) +
      tag("formData",tag("coverPageHeader",tag("issuerInfo",tag("issuerCik",full) + field))) + "</edgarSubmission>");
    if (i === 3 || i === 11) continue;
    const fact = {accn: report, form: "10-Q", fp: "Q2", fy: 2027, filed: prior};
    const facts = [{...fact, val: -1_000, start: "2026-08-02", end: "2026-10-31"},
      {...fact, val: -9_000, start: i === 1 ? "2025-07-27" : "2025-08-03", end: "2025-11-01"},
      {...fact, val: 5_000, start: "2026-05-03", end: "2026-10-31"}];
    if (i === 5) facts.push({...facts[1], val: 0});
    if (i === 9) facts.splice(0, 2);
    if (i === 10) facts[0].val = facts[1].val;
    files.set("https://data.sec.gov/api/xbrl/companyconcept/CIK" + full + "/us-gaap/NetIncomeLoss.json",
      JSON.stringify({cik: Number(cik), taxonomy: "us-gaap", tag: "NetIncomeLoss", units: {USD: facts}}));
  }
  files.set(iwmIndexUrl(prior), JSON.stringify(rows));
  return files;
}

test("the holdings screen requires three new statutory comparisons and exact period counts", () => {
  const base = {date:prior,holdingsDate:"2026-09-30",indexAt:released,receivedAt:cutoff,
    higher:2,lower:1,unchanged:0,quarterly:1,annual:2,screened:4,candidates:4,weight:0.19};
  const hash = "b".repeat(64);
  const s = iwmStatementSignal(base,hash);
  assert.equal(iwmStatementInput(edition([s]),prior,open)?.candidate,1);
  assert.equal(iwmStatementInput(edition([s,s]),prior,open),null);
  assert.equal(iwmStatementInput(edition([signal()]),prior,open),null);
  assert.equal(iwmStatementInput(edition([s],open),prior,open),null);
  assert.equal(point([s]),null);
  assert.throws(()=>iwmStatementSignal({...base,annual:1},hash));
  assert.throws(()=>iwmStatementSignal({...base,annual:1,higher:1},hash));
  assert.throws(()=>iwmStatementSignal({...base,holdingsDate:prior},hash));
  assert.throws(()=>iwmStatementSignal({...base,screened:3},hash));
  assert.throws(()=>iwmStatementSignal({...base,weight:0},hash));
  assert.throws(()=>iwmStatementSignal({...base,indexAt:prior+"T21:00:00.000Z"},hash));
  assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
});

test("the filings comparison independently checks listings, clocks, classes and matching income periods", async t => {
  const root = await mkdtemp(join(tmpdir(), "iwm-statements-"));
  try {
    const files = inputs();
    const rows = JSON.parse(files.get(iwmIndexUrl(prior))!);
    // The joint report has its own eligibility. Use three genuine filing fixtures,
    // one absent class, one mismatched period and one premature acceptance.
    const ids = ["1000","1001","1003","1005","1009","1010","1011"];
    const statutory = rows.filter((r:{cik:string;formType:string})=>ids.includes(r.cik) && r.formType==="10-Q");
    files.set(iwmIndexUrl(prior),JSON.stringify(statutory));
    for (const cik of ids) {
      const code = cik.padStart(10,"0");
      const url = "https://data.sec.gov/submissions/CIK" + code + ".json";
      const company = JSON.parse(files.get(url)!);
      const r = company.filings.recent;
      for (const k of Object.keys(r)) r[k].splice(1,1);
      r.isXBRL=[1,0];
      if(cik==="1009")r.acceptanceDateTime[0]="2026-12-11T13:00:00.000Z";
      files.set(url,JSON.stringify({...company,entityType:"operating",sic:"1234",tickers:["TEST"],exchanges:["Nasdaq"]}));
      if(cik==="1000"){
        const folder=base+cik+"/"+r.accessionNumber[1].replaceAll("-","")+"/";
        const xml=folder+"primary_doc.xml";
        files.set(xml,files.get(xml)!.replace("</issuerCusips>","<issuerCusipNumber/></issuerCusips>"));
        files.set(folder+"xslSCHEDULE_13G_X02/primary_doc.xml","<div>SCHEDULE 13G/A</div>"+
          "(Name of Issuer) Common Stock (Title of Class of Securities) <span>"+cusip(0)+"</span> (CUSIP Number)");
      }
      if(cik==="1005") {
        const key = "https://data.sec.gov/api/xbrl/companyconcept/CIK" + code + "/us-gaap/NetIncomeLoss.json";
        const concept = JSON.parse(files.get(key)!);
        concept.units.USD.pop();
        files.set(key,JSON.stringify(concept));
      }
    }
    t.mock.timers.enable({apis:["Date"],now:Date.parse(cutoff)});
    const calls:string[]=[];
    t.mock.method(globalThis,"fetch",async (url:string) => {
      calls.push(url);
      assert.ok(files.has(url),"Unexpected SEC fixture request " + url);
      return new Response(files.get(url),{status:200,headers:{"Last-Modified":new Date(released).toUTCString()}});
    });
    const original=await prepareIwmEarnings(root);
    assert.ok("verified" in original && original.verified===0);
    const initial=calls.length;
    assert.equal(initial,5);
    const stats=await prepareIwmStatements(root);
    assert.ok("verified" in stats && stats.verified===3 && "excluded" in stats);
    assert.deepEqual(stats.excluded,{issuer:0,listing:0,timing:1,period:0,repeat:0,identity:2,comparison:1});
    assert.equal(new Set(calls).size,calls.length,"the checked index and roster must not be fetched twice");
    const readings=await loadIwmStatements(root,cutoff);
    assert.deepEqual(readings[0].metrics.map(m=>m.value),[2,0,1,3,0,7,7,0.1998]);
    assert.equal(iwmStatementInput(edition(readings),prior,open)?.candidate,1);
    const count=calls.length;
    await verifyIwmStatements(root,readings,cutoff);
    const prepared=renderListedReports(await iwmStatementStatus(root,edition([]),cutoff));
    assert.match(prepared,/Prepared for review/);
    assert.match(prepared,/2 for share class/);
    assert.match(prepared,/1 for incomparable income figures/);
    assert.match(renderListedReports(await iwmStatementStatus(root,edition(readings),cutoff)),/Matched to this issue/);
    assert.deepEqual(await prepareIwmStatements(root),stats);
    const tampered=structuredClone(readings);
    tampered[0].metrics[2].value=0;
    await assert.rejects(verifyIwmStatements(root,tampered,cutoff),/original/);
    const dir=join(root,".consensus","private-iwm-statutory-income","v2");
    const manifest=JSON.parse(await readFile(join(dir,"2026-12-14.json"),"utf8"));
    await writeFile(join(dir,manifest.documents[1].sha256+".json"),'"changed"');
    await assert.rejects(verifyIwmStatements(root,readings,cutoff));
    assert.equal(count,calls.length);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("only verified issuer, accession, date and duration pairs survive, with private immutable replay", async t => {
  const root = await mkdtemp(join(tmpdir(), "iwm-earnings-"));
  try {
    const files = inputs();
    t.mock.timers.enable({apis: ["Date"], now: Date.parse(cutoff)});
    const calls: string[] = [];
    t.mock.method(globalThis,"fetch",async (url: string, init: RequestInit) => {
      calls.push(url);
      assert.equal(init.redirect, "error");
      assert.ok(files.has(url), "Unexpected fixture request " + url);
      return new Response(files.get(url), {status: 200, headers: {"Last-Modified":new Date(released).toUTCString()}});
    });
    assert.deepEqual(await loadIwmEarnings(root, cutoff), []);
    const summary = await prepareIwmEarnings(root);
    assert.deepEqual(summary, {status: "verified", prior, target: "2026-12-14", holdingsDate: "2026-09-30",
      identifiedHoldings: 1500, candidates: 10, screened: 10, verified: 2, receivedAt: cutoff, documents: files.size});
    const times = calls.length;
    assert.equal(times, files.size);
    const signals = await loadIwmEarnings(root, cutoff);
    assert.equal(signals.length, 1);
    assert.deepEqual(signals[0].metrics.map(m => m.value), [1,0,1,10,10,0.1332]);
    assert.equal(point(signals)?.candidate, 1);
    await verifyIwmEarningsOriginals(root, signals, cutoff);
    assert.deepEqual(await prepareIwmEarnings(root), summary);
    assert.equal(calls.length, times);
    const altered = structuredClone(signals);
    altered[0].metrics[0].value++;
    await assert.rejects(verifyIwmEarningsOriginals(root, altered, cutoff), /original SEC/);
    await assert.rejects(verifyIwmEarningsOriginals(root, signals, "2026-12-15T13:20:00.000Z"), /original SEC/);
    await assert.rejects(verifyIwmEarningsOriginals(root, signals, "2026-12-13T11:44:59.999Z"));
    const dir = join(root, ".consensus", "private-iwm-filing-earnings", "v1");
    const path = join(dir, "2026-12-14.json");
    const manifest = JSON.parse(await readFile(path, "utf8"));
    const body = join(dir, manifest.documents.at(-1).sha256 + ".json");
    await writeFile(body, JSON.stringify("corrupted"));
    await assert.rejects(verifyIwmEarningsOriginals(root, signals, cutoff));
    assert.equal(calls.length, times);
  } finally { await rm(root, {recursive:true, force:true}); }
});

test("bounded screening with no qualifying income facts returns no signal and never retries a later issuer", async t => {
  const root = await mkdtemp(join(tmpdir(), "iwm-empty-"));
  try {
    const files = inputs(), rows: object[] = [];
    const catalogue = (id: string) => "https://data.sec.gov/submissions/CIK" + id + ".json";
    for (let i = 0; i < 25; i++) {
      const cik = String(1000 + i), full = cik.padStart(10, "0");
      const accessionNumber = [full + "-26-000001", full + "-26-000002"];
      const form = ["10-Q","8-K"];
      form.forEach((formType,j) => rows.push({cik, formType, dateFiled: "20261211", companyName: name(i),
        fileName: "edgar/data/" + cik + "/" + accessionNumber[j] + ".txt"}));
      files.set(catalogue(full), JSON.stringify({cik: full, filings: {recent: {
        accessionNumber, form, reportDate: ["2026-10-31",prior], filingDate: [prior,prior],
        acceptanceDateTime: ["2026-12-11T20:45:00.000Z","2026-12-11T20:15:00.000Z"],
        primaryDocument: ["quarter.htm","notice.htm"], items: ["","8.01,9.01"],
      }}}));
    }
    files.set(iwmIndexUrl(prior), JSON.stringify(rows.reverse()));
    t.mock.timers.enable({apis:["Date"], now: Date.parse(cutoff)});
    const requested: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string) => {
      requested.push(url);
      assert.ok(files.has(url));
      return new Response(files.get(url), {headers: {"Last-Modified":new Date(released).toUTCString()}});
    });
    const summary = await prepareIwmEarnings(root);
    assert.deepEqual(summary, {status: "no-comparable-reports", prior, target: "2026-12-14",
      holdingsDate: "2026-09-30", identifiedHoldings: 1500, candidates: 25,
      screened: 24, verified: 0, receivedAt: cutoff, documents: 29});
    assert.equal(requested.at(-1), catalogue("0000001023"));
    assert.ok(!requested.includes(catalogue("0000001024")));
    assert.deepEqual(await loadIwmEarnings(root, cutoff), []);
    assert.deepEqual(await prepareIwmEarnings(root), summary);
    t.mock.timers.setTime(Date.parse(open));
    assert.deepEqual(await prepareIwmEarnings(root), {status: "outside-nightly-window"});
    assert.deepEqual(await loadIwmEarnings(root, "2026-12-15T12:30:00.000Z"), []);
    assert.equal(requested.length, 29);
  } finally { await rm(root, {recursive:true, force:true}); }
});

test("a blocked, oversized or premature index never creates an approved capture or a fallback request", async t => {
  const root = await mkdtemp(join(tmpdir(),"iwm-index-"));
  try {
    t.mock.timers.enable({apis:["Date"], now: Date.parse(cutoff)});
    let calls = 0;
    t.mock.method(globalThis,"fetch",async () => {
      if (++calls === 1) return new Response("unavailable", {status: 403});
      if (calls === 3) return new Response(new Uint8Array(12_000_001));
      return new Response("[]", {status: 200, headers: {"Last-Modified":"Fri, 11 Dec 2026 22:00:00 GMT"}});
    });
    await assert.rejects(prepareIwmEarnings(root), /403/);
    await assert.rejects(prepareIwmEarnings(root), /release clock/);
    await assert.rejects(prepareIwmEarnings(root), /exceeds/);
    assert.deepEqual(await loadIwmEarnings(root, cutoff), []);
    assert.equal(calls, 3);
  } finally { await rm(root, {recursive:true, force:true}); }
});
