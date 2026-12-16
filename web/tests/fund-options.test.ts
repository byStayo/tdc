import assert from "node:assert/strict";
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import test from "node:test";
import {optionCover, optionDocument, optionFilers, renderedOptions, type OptionFiler} from "../lib/consensus/fund-option-identity.ts";
import {collectFundOptions, loadFundOptions, optionAccessions, verifyFundOptionOriginals} from "../lib/consensus/fund-options-source.ts";
import {ETF_CONTRACTS, replaceFundOptions, validateFundOptions} from "../lib/consensus/fund-options.ts";
import {observationDigest} from "../lib/consensus/history.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const at="2026-12-15T11:30:00.000Z";
const ids = {
  SPY:["US78462F1030","State Street SPDR S&P 500 ETF","State Street SPDR S&P 500 ETF Trust"],
  QQQ:["US46090E1038","Invesco QQQ Trust","Invesco QQQ Trust"],
  IWM:["US4642876555","iShares Russell 2000 ETF","iShares Russell 2000 ETF"],
  DIA:["US78467X1090","State Street SPDR Dow Jones Industrial Average ETF Trust","State Street SPDR Dow Jones Industrial Average ETF Trust"],
  TLT:["US4642874329","iShares 20+ Year Treasury Bond","iShares 20+ Year Treasury Bond ETF"],
};
const titles={SPY:ids.SPY[2],QQQ:"INVESCO QQQ TRUST SERIES 1",IWM:"ISHARES RUSSELL 2000 ETF",
  DIA:"STATE STREET SPDR DOW JONES IN",TLT:ids.TLT[2]};
const b64 = (s:string) => Buffer.from(s).toString("base64");

function fixture(mutate=(s:string)=>s){
  const archive=new Map<string,string>();
  const payload:Record<string,unknown>={};
  for(const code of ["EPI","THRV"] as const){
    const written=code==="EPI";
    const f=optionFilers[code], cik=f.cik;
    const [file,lei,slei,id,end] = written ?
      ["811-09253","549300XROIY0CTN7RZ24","254900U9NBAX9HQY4606","C000242810","2027-03-31"]:
      ["811-24093","529900ODPUDT6NC61J41","5299003FQ43X8A0PL038","C000263198","2026-12-31"];
    const accessionNumber=[cik+"-26-000107",cik+"-26-000106"];
    const reportDate=["2026-09-30","2026-06-30"];
    const filingDate=["2026-11-19","2026-08-26"];
    const acceptanceDateTime=["2026-11-19T15:00:00.000Z","2026-08-26T14:00:00.000Z"];
    const submissions=JSON.stringify({name:f.name,cik,filings:{recent:{
      form:["NPORT-P","NPORT-P"],reportDate,filingDate,acceptanceDateTime,accessionNumber}}});
    const series=accessionNumber.map((a,i)=>
      `<tr><td>NPORT-P</td><td><a href="${new URL(optionCover(code,a)).pathname}">Filing</a></td>
      <td>Fund</td><td>${filingDate[i]}</td></tr>`).join("");
    archive.set("https://data.sec.gov/submissions/CIK"+cik+".json",submissions);
    archive.set("https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK="+f.series+
      "&type=NPORT-P&owner=exclude&count=40",series);
    const originals=accessionNumber.map((accession,i)=>{
      const uri=optionDocument(code,accession)+"primary_doc.xml";
      const index=`Form NPORT-P - Monthly Portfolio
         SEC Accession No. ${accession} Filing Date ${filingDate[i]} Accepted ${filingDate[i]} 10:00:00
         Documents 1 Period of Report ${reportDate[i]} <a href="${new URL(uri).pathname}">Original</a>`;
      const rows=f.scope.map((key,j)=>{
        const [isin,name,title]=ids[key];
        return `<invstOrSec><title>${titles[key].replace("&","&amp;")}</title><assetCat>DE</assetCat><units>NC</units><balance>${written?-2:2}</balance>
          <curCd>USD</curCd><invCountry>US</invCountry><isRestrictedSec>N</isRestrictedSec>
          <derivativeInfo><optionSwaptionWarrantDeriv derivCat="OPT">
          <descRefInstrmnt><otherRefInst><issuerName>${name.replace("&","&amp;")}</issuerName>
          <issueTitle>${title.replace("&","&amp;")}</issueTitle><identifiers><isin value="${isin}"/>
          <cusip value="${isin.slice(2,11)}"/><ticker value="${key}"/></identifiers></otherRefInst></descRefInstrmnt>
          <shareNo>100</shareNo><exercisePriceCurCd>USD</exercisePriceCurCd>
          <exercisePrice>${100+j+i}.25</exercisePrice><expDt>${i?"2026-07-17":"2026-10-16"}</expDt>
          <putOrCall>${written?"Call":"Put"}</putOrCall><writtenOrPur>${written?"Written":"Purchased"}</writtenOrPur>
          </optionSwaptionWarrantDeriv></derivativeInfo></invstOrSec>`;
      });
      const doc=mutate(`<edgarSubmission xmlns="http://www.sec.gov/edgar/nport">
        <headerData><submissionType>NPORT-P</submissionType><isConfidential>false</isConfidential>
        <filerInfo><filer><issuerCredentials><cik>${cik}</cik></issuerCredentials></filer>
        <seriesClassInfo><seriesId>${f.series}</seriesId><classId>${id}</classId></seriesClassInfo>
        </filerInfo></headerData><formData><genInfo>
        <regCik>${cik}</regCik><regName>${f.name}</regName><regFileNumber>${file}</regFileNumber><regLei>${lei}</regLei>
        <seriesId>${f.series}</seriesId><seriesLei>${slei}</seriesLei><seriesName>${f.portfolio}</seriesName>
        <isFinalFiling>N</isFinalFiling><repPdDate>${reportDate[i]}</repPdDate><repPdEnd>${end}</repPdEnd></genInfo>
        <fundInfo><netAssets>1000000</netAssets><totAssets>1010000</totAssets><totLiabs>10000</totLiabs></fundInfo>
        <invstOrSecs>${rows.join("")}</invstOrSecs></formData></edgarSubmission>`);
      archive.set(optionCover(code,accession),index);
      archive.set(uri,doc);
      return {accession,index:b64(index),document:b64(doc)};
    });
    payload[code]={series:b64(series),submissions:b64(submissions),originals};
  }
  return {archive, data:Buffer.from(JSON.stringify(payload))};
}

test("read both SEC series and the four originals, then replay without a single network request",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-reported-options-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const {archive}=fixture(), seen:string[]=[];
  const get:typeof fetch=async (url,opts)=>{
    const path=String(url);
    assert.equal(opts?.redirect,"error");
    assert.ok(archive.has(path),path);
    seen.push(path);
    t.mock.timers.tick(600);
    return new Response(archive.get(path));
  };
  assert.equal(await loadFundOptions(root,at),null);
  await assert.rejects(collectFundOptions(root,async (url,opts)=>{
    const response=await get(url,opts);
    return String(url).endsWith(".xml") ? new Response("<html>Temporary issue</html>") : response;
  }));
  assert.equal(await loadFundOptions(root,new Date().toISOString()),null);
  seen.length=0;
  const s=await collectFundOptions(root,get);
  const cutoff=new Date().toISOString();
  assert.equal(seen.length,12);
  assert.equal(new Set(seen).size,12);
  assert.equal(s.id,ETF_CONTRACTS);
  assert.equal(s.source.observedAt,"2026-09-30");
  assert.equal(s.source.releasedAt,"2026-11-19T15:00:00.000Z");
  assert.equal(s.scores.daily,null);
  assert.deepEqual(s.directionalInstruments,[]);
  assert.deepEqual(s.metrics.map(m=>m.value),[2.01,2.03,2.01,2.03,2.03,2.05,2.05,2.07,2.03,2.05]);
  assert.deepEqual(s.fundOptionReports![0].positions.QQQ,{lines:1, basisPoints:201,finalExpiry:"2026-10-16"});
  for (const r of s.fundOptionReports!) {
    assert.ok(renderedOptions(r).startsWith(optionDocument(r.fund,r.accession)));
    assert.ok(renderedOptions(r).endsWith("/xslFormNPORT-P_X01/primary_doc.xml"));
  }
  const old={signals:[],cutoff,sourcesAttempted:0} as unknown as Snapshot;
  const view=replaceFundOptions(old,s);
  assert.equal(old.signals.length,0);
  assert.equal(replaceFundOptions(view,null).signals.length,0);
  assert.notEqual(observationDigest(view),observationDigest(old));
  assert.deepEqual(await collectFundOptions(root,get),s);
  assert.equal(seen.length,12);
  await verifyFundOptionOriginals(root,view.signals,cutoff);
  await assert.rejects(loadFundOptions(root,at));
  await assert.rejects(verifyFundOptionOriginals(root,[{...s,source:{...s.source,sha256:"0".repeat(64)}}],cutoff));
  assert.throws(()=>validateFundOptions([s,s],cutoff));
  assert.throws(()=>validateFundOptions([{...s,scores:{...s.scores,daily:1}}],cutoff));
  assert.throws(()=>validateFundOptions([{...s,id:"proxy"}],cutoff));
  assert.throws(()=>validateFundOptions([s],"2027-03-01T12:00:00.000Z"));
  for(const update of [
    {basisPoints:900}, {basisPoints:1.25}, {finalExpiry:"2026-11-19"}, {finalExpiry:"2026-09-30"}, {lines:0},
  ]) {
    const other=structuredClone(s);
    Object.assign(other.fundOptionReports![0].positions.QQQ!,update);
    assert.throws(()=>validateFundOptions([other],cutoff));
  }
  const folder=join(root,".consensus/private-sec-fund-options/v1");
  const files=async (name:string)=>readdir(join(folder,name));
  assert.equal((await files("originals")).length,8);
  assert.equal((await files("catalogs")).length,4);
  assert.equal((await files("checks")).length,1);
  const path=join(folder,"originals",(await files("originals"))[0]);
  assert.equal((await stat(path)).mode & 0o077,0);
  const saved=await readFile(path,"utf8");
  await writeFile(path,JSON.stringify({...JSON.parse(saved),sha256:"0".repeat(64)}));
  await assert.rejects(loadFundOptions(root,cutoff));
  await writeFile(path,saved);
  t.mock.timers.tick(86400000);
  assert.equal(await loadFundOptions(root,new Date().toISOString()),null);
  assert.deepEqual(await collectFundOptions(root,get),s);
  assert.equal(seen.length,16);
  assert.deepEqual(await loadFundOptions(root,cutoff),s);
  // A second collection has four more catalog files in arbitrary order.
  // Alter only the first date's inventory, whose digest is in its own receipt.
  const receipt=JSON.parse(await readFile(join(folder,"checks","2026-12-15.json"),"utf8"));
  const catalog=join(folder,"catalogs",receipt.catalogs[0]+".json");
  await writeFile(catalog,JSON.stringify({...JSON.parse(await readFile(catalog,"utf8")),url:"wrong"}));
  await assert.rejects(loadFundOptions(root,cutoff));
  assert.deepEqual(await loadFundOptions(root,new Date().toISOString()),s);
});

test("withhold mismatches in dates, entity, units, reference, side, exercise and totals",()=>{
  const changes:Buffer[]=[];
  for(const [from,to] of [
    [">NPORT-P<",">NPORT-P/A<"],[">false<",">true<"],["S000094663","S000094666"],["2026-09-30","2026-09-29"],
    ["1000000<","999999<"],[">NC<",">SH<"],[">-2<",">2<"],[">-2<",">-2.5<"],[">Call<",">Put<"],
    ["Written","Purchased"],["4642874329","4642874325"],["78462F103\"","78462F104\""],["ticker value=\"QQQ","ticker value=\"DIA"],
    ["INVESCO QQQ TRUST SERIES 1","MINI INDEX"],["<shareNo>","<principalAmount>50</principalAmount><shareNo>"],
    [">100<",">10<"],[">USD<",">CAD<"],[">100.25<",">0<"],["2026-10-16","2027-06-18"],
    ["2026-10-16","2026-09-30"],["<invstOrSecs>","<invstOrSecs><invstOrSec/>"],
  ]){
    const {data}=fixture(doc=>doc.replace(from,to));
    changes.push(data);
  }
  const {data}=fixture(doc=>doc.replace(/(<invstOrSec>[\s\S]*?<\/invstOrSec>)/,"$1$1"));
  changes.push(data);
  // Parse the synthetic mutations in one interpreter. The positive control
  // uses the same importer and units as the required negative cases.
  const batch=spawnSync("python3",["-B","-c",`
import sys, json, importlib
sys.path.insert(0,"scripts")
read = importlib.import_module("read-fund-options")
docs = json.load(sys.stdin)
assert len(read.inspect(docs[0])) == 4
for n, doc in enumerate(docs[1:]):
    try:
        read.inspect(doc)
    except ValueError:
        continue
    raise AssertionError("Accepted mutation " + str(n))
`],{input:JSON.stringify([fixture().data,...changes].map(b=>JSON.parse(b.toString()))),
    timeout:90_000,encoding:"utf8"});
  assert.equal(batch.status,0,batch.stderr);
});

test("require both adjacent original submissions and authentic links from this series",()=>{
  const payload=JSON.parse(fixture().data.toString()).EPI;
  const listing=Buffer.from(payload.series,"base64");
  const sub=Buffer.from(payload.submissions,"base64");
  const get=(a:Buffer,b:Buffer,code:OptionFiler="EPI")=>optionAccessions(code,a,b,at);
  assert.equal(get(listing,sub).length,2);
  assert.throws(()=>get(listing,sub,"THRV"));
  assert.throws(()=>get(Buffer.concat([listing,listing]),sub));
  assert.throws(()=>get(Buffer.from(listing.toString().replace("1081400","1081401")),sub));
  assert.throws(()=>get(listing,Buffer.from(sub.toString().replace("NPORT-P","NPORT-P/A"))));
  assert.throws(()=>get(listing,Buffer.from(sub.toString().replace("2026-09-30","2026-06-30"))));
  assert.throws(()=>optionAccessions("EPI",listing,sub,"2026-11-19T14:59:59.999Z"));
  assert.throws(()=>optionDocument("EPI","bad"));
});
