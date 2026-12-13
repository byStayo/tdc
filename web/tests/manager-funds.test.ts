import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fundManagers, fundAccession } from "../lib/consensus/manager-identity.ts";
import { filingAvailable, managerFundsSignal, validateManagerFunds } from "../lib/consensus/manager-funds.ts";
import { managerFilings, seriesForQuarter, collectManagerFunds, loadManagerFunds, verifyManagerOriginals } from "../lib/consensus/manager-source.ts";
import { dailyRevisions } from "../lib/consensus/daily-revisions.ts";

const morning = "2026-12-13T13:00:00.000Z";
const later = "2026-12-13T14:00:00.000Z";
const names = [
  ["78462F103", "STATE STR SPDR S&amp;P 500 ETF T", "TR UNIT"],
  ["46090E103", "INVESCO QQQ TR", "UNIT SER 1"],
  ["464287655", "ISHARES TR", "RUSSELL 2000 ETF"],
  ["78467X109", "STATE STR SPDR DOW JONES IND", "UT SER 1"],
  ["464287432", "ISHARES TR", "20 YR TR BD ETF"],
];
function fixture() {
  const map = new Map<string,string>();
  for (const [i, {name,cik}] of fundManagers.entries()) {
    const filings = [
      { period:"2026-09-30", accepted:"2026-11-16T21:00:00.000Z", filed:"2026-11-16", amount:38 },
      { period:"2026-06-30", accepted:"2026-08-14T16:00:00.000Z", filed:"2026-08-14", amount:26 },
    ];
    if (i === 2) filings.push({period:"2026-06-30",accepted:"2026-09-01T22:14:00.000Z",filed:"2026-09-02",amount:56});
    const accessionNumber = filings.map((_,j)=>cik+"-26-00000"+(j+1));
    const form = filings.map((_,j)=>j===2 ? "13F-HR/A" : "13F-HR");
    map.set("https://data.sec.gov/submissions/CIK"+cik+".json", JSON.stringify({ name, cik, filings: { recent:{
      form, accessionNumber, reportDate:filings.map(r=>r.period), acceptanceDateTime:filings.map(r=>r.accepted),
      filingDate:filings.map(r=>r.filed) } } }));
    for (const [j,{period,amount}] of filings.entries()) {
      const path = fundAccession(cik,accessionNumber[j]);
      const day = period.slice(5)+"-2026";
      const cover = `<edgarSubmission xmlns="http://www.sec.gov/edgar/thirteenffiler">
        <headerData><submissionType>${form[j]}</submissionType><filerInfo><liveTestFlag>LIVE</liveTestFlag>
          <filer><credentials><cik>${cik}</cik></credentials></filer><periodOfReport>${day}</periodOfReport>
        </filerInfo></headerData><formData><coverPage><reportCalendarOrQuarter>${day}</reportCalendarOrQuarter>
        <filingManager><name>${name}</name></filingManager><reportType>13F HOLDINGS REPORT</reportType>
        ${j===2?"<isAmendment>true</isAmendment><amendmentNo>1</amendmentNo><amendmentInfo><amendmentType>RESTATEMENT</amendmentType></amendmentInfo>":""}
        </coverPage><summaryPage><tableEntryTotal>15</tableEntryTotal><tableValueTotal>1500</tableValueTotal>
        <otherIncludedManagersCount>0</otherIncludedManagersCount></summaryPage></formData></edgarSubmission>`;
      const table = `<informationTable xmlns="http://www.sec.gov/edgar/document/thirteenf/informationtable">${names.flatMap(([cusip,issuer,kind])=>
        ["","Put","Call"].map((side,n)=>`<infoTable><nameOfIssuer>${issuer}</nameOfIssuer><titleOfClass>${kind}</titleOfClass>
         <cusip>${cusip}</cusip><value>100</value><shrsOrPrnAmt><sshPrnamt>${amount+n}</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
         ${side?"<putCall>"+side+"</putCall>":""}<investmentDiscretion>SOLE</investmentDiscretion></infoTable>`)).join("")}</informationTable>`;
      map.set(path+"primary_doc.xml",cover);
      map.set(path+"FILE.XML",table);
      map.set(path+"index.json",JSON.stringify({directory:{name:new URL(path).pathname.slice(0,-1),
        item:[{name:"primary_doc.xml",size:Buffer.byteLength(cover)}, {name:"FILE.XML",size:Buffer.byteLength(table)}]}}));
    }
  }
  return map;
}

test("actual SEC filing day takes precedence over the preceding night's acceptance", () => {
  assert.equal(filingAvailable({filed:"2026-09-02",accepted:"2026-09-01T22:14:00.000Z"}),"2026-09-02T10:00:00.000Z");
  assert.throws(()=>filingAvailable({filed:"2026-09-02",accepted:"2026-09-03T22:14:00.000Z"}));
  assert.throws(()=>filingAvailable({filed:"2026-09-02",accepted:"2026-09-01T18:14:00.000Z"}));
  const m=fundManagers[2], archive=fixture();
  const src=JSON.parse(archive.get("https://data.sec.gov/submissions/CIK"+m.cik+".json")!);
  const entries=managerFilings(src,m,morning);
  assert.throws(()=>seriesForQuarter(entries.slice(2),"2026-06-30"));
  assert.throws(()=>seriesForQuarter([...entries,entries[1]],"2026-06-30"));
  assert.throws(()=>managerFilings(src,m,"2026-10-01T10:00:00.000Z"));
  assert.throws(()=>managerFilings(src,fundManagers[0],morning));
  src.filings.recent.form[0]="13F-NT";
  assert.throws(()=>managerFilings(src,m,morning));
});

test("three stable groups reconcile both quarters across all five ETFs, replacing a restatement once", async t => {
  const root = await mkdtemp(join(tmpdir(),"tdc-manager-proof-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:["Date"],now:Date.parse(morning)});
  const archive=fixture(), seen:string[]=[];
  const get:typeof fetch = async (url, options) => {
    const path = String(url);
    assert.equal(options?.redirect,"error");
    assert.ok(archive.has(path),path);
    seen.push(path);
    t.mock.timers.tick(550);
    return new Response(archive.get(path));
  };
  const s=await collectManagerFunds(root,get);
  assert.equal(seen.length,24);
  assert.equal(new Set(seen).size,24);
  assert.equal(s.source.releasedAt,"2026-11-16T21:00:00.000Z");
  assert.equal(s.source.observedAt,"2026-09-30");
  assert.deepEqual(s.managerFunds![2].previous.positions.TLT,{shares:56,calls:58,puts:57});
  assert.equal(s.managerFunds![2].previous.filings.length,2);
  assert.equal(s.metrics.length,5);
  assert.ok(s.metrics.every(m=>m.value===2));
  assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
  validateManagerFunds([s],later);
  assert.throws(()=>validateManagerFunds([s,s],later));
  assert.throws(()=>validateManagerFunds([{...s,scores:{...s.scores,daily:1}}],later));
  assert.throws(()=>managerFundsSignal(s.managerFunds!,s.source.retrievedAt,s.source.sha256!,"2027-04-03T15:00:00.000Z"));
  assert.equal((await collectManagerFunds(root,get)).source.sha256,s.source.sha256);
  assert.equal(seen.length,24);
  assert.equal(await loadManagerFunds(root,"2026-12-14T13:00:00.000Z"),null);
  const changed=structuredClone(s);
  changed.managerFunds![0].current.positions.SPY.calls++;
  await assert.rejects(verifyManagerOriginals(root,[changed],later));
  const dir=join(root,".consensus/private-etf-13f/v1/originals");
  const checks = join(dir, "..", "checks");
  const saved = await readdir(checks);
  assert.equal(saved.length, 1);
  assert.deepEqual(await readFile(join(checks,saved[0])), await readFile(join(dir,"..","latest.json")));
  const first=join(dir,(await readdir(dir))[0]);
  assert.equal((await stat(dir)).mode & 0o077,0);
  assert.equal((await stat(first)).mode & 0o077,0);
  const raw=JSON.parse(await readFile(first,"utf8"));
  await writeFile(first,JSON.stringify({...raw,sha256:"x".repeat(64)}));
  await assert.rejects(loadManagerFunds(root,later));
});

test("reject mismatched covers, double-counted shares, missing options and wrong units before aggregation", () => {
  const m=fundManagers[0], docs=fixture();
  const base=fundAccession(m.cik,m.cik+"-26-000001");
  const cover=docs.get(base+"primary_doc.xml")!, table=docs.get(base+"FILE.XML")!;
  const info = JSON.stringify({ cik:m.cik,name:m.name,period:"2026-09-30",amendment:0 });
  const parser = fileURLToPath(new URL("../scripts/manager_funds.py",import.meta.url));
  const parse=(c:string,t:string)=>spawnSync("python3",["-B",parser],{
    input:info+"\n"+Buffer.byteLength(c)+"\n"+c+t,encoding:"utf-8",timeout:8000,
  });
  assert.equal(parse(cover,table).status,0);
  for (const [c,t] of [
    [cover.replace(">1500<",">1501<"),table],
    [cover.replace(">15<",">16<"),table],
    [cover.replace(m.cik,fundManagers[1].cik),table],
    [cover.replace("<summaryPage>","<summaryPage><isConfidentialOmitted>true</isConfidentialOmitted>"),table],
    [cover,table.replace("464287432","464287655")],
    [cover,table.replace(">SH<",">PRN<")],
    [cover,table.replace("<putCall>Put</putCall>","")],
    [cover,table.replace("<putCall>Call</putCall>","<putCall>Unknown</putCall>")],
    [cover,table.replace("<cusip>","<otherManager>2</otherManager><cusip>")],
    [cover,table.replace(">38<",">0<")],
    [cover,table.replace("<value>100</value>","<value>100</value><value>100</value>")],
    [cover,"<!DOCTYPE t>"+table],
  ]) {
    const r=parse(c,t);
    assert.equal(r.status,1);
    assert.match(r.stderr,/13F verification failed/);
    assert.equal(r.stdout,"");
  }
});

test("the preparation checks exactly the daily chart sessions and flags a revision after capture",async()=>{
  const result=await dailyRevisions(".","2026-12-11",async(_root,window,options)=>{
    assert.deepEqual(window,{from:"2026-11-12",through:"2026-12-11"});
    assert.deepEqual(options,{live:true});
    const change={timing:"after-capture",timeframe:"1d",fields:["close"],
      candidateSessions:["2026-12-08"],possibleDailyOhlcSessions:["2026-12-08"]};
    return {reviewNeeded:true,funds:[{fund:"TLT",overlaps:[change,{...change,timing:"before-capture"}]}]} as never;
  });
  assert.equal(result.status,"review_needed");
  assert.equal(result.attention.length,1);
  assert.equal(result.attention[0].fund,"TLT");
  await assert.rejects(dailyRevisions(".","2026-12-12"));
});
