import assert from "node:assert/strict";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {iwmIndexUrl} from "../lib/consensus/iwm-earnings-point.ts";
import {listedIncomeInput,listedIncomeSignal} from "../lib/consensus/listed-income-point.ts";
import {listedIncomeStatus,loadListedIncome,prepareListedIncome,verifyListedIncomeOriginals} from "../lib/consensus/listed-income-source.ts";
import {renderListedReports} from "../lib/consensus/private-study-board.ts";
import {dailyPoint,dailyReleaseAfter} from "../lib/consensus/daily-rule-features.ts";
import {verifyDailyPoint} from "../lib/consensus/daily-rule-trials.ts";
import {applyScoringPolicy,calculateConsensus} from "../lib/consensus/engines/v2.ts";
import {validateSnapshot} from "../lib/consensus/history.ts";
import {freezeConsensus} from "../lib/consensus/as-issued.ts";
import type {Signal,Snapshot} from "../lib/consensus/types.ts";

const prior="2026-12-11",target="2026-12-14",cutoff="2026-12-13T11:45:00.000Z";
const open="2026-12-14T14:30:00.000Z", indexAt="2026-12-12T03:07:17.000Z";
const valid={date:prior,receivedAt:cutoff,indexAt,candidates:4,screened:4,higher:2,lower:1,unchanged:1,quarterly:2,annual:2};
const signal=()=>listedIncomeSignal(valid,"b".repeat(64));
async function issue(rows:Signal[]){
  const original:Snapshot=JSON.parse(await readFile("public/consensus/2026-12-13T05-19-25-787Z.json","utf8"));
  const asOf={...original,issuedAt:cutoff,cutoff,id:cutoff.replace(/[:.]/g,"-"),consensus:undefined,forecasts:undefined,
    sourcesAttempted:original.sourcesAttempted+1,signals:[...original.signals,...rows]};
  return freezeConsensus(applyScoringPolicy(asOf));
}

test("corporate statement breadth is independent of TLT fund income and never votes on collection",async()=>{
  const sample=signal(),snapshot=await issue([sample]);
  validateSnapshot(snapshot);
  const market=dailyPoint(snapshot,"market-statements","MARKET",target)!;
  assert.equal(market.candidate,1);
  assert.equal(dailyPoint(snapshot,"bond-statements","TLT",target)?.candidate,-1);
  assert.equal(dailyPoint(snapshot,"fund-statements","DIA",target)?.candidate,1);
  assert.equal(dailyPoint(snapshot,"fund-statements","IWM",target),null);
  assert.equal(dailyPoint(snapshot,"fund-statements","TLT",target),null);
  assert.equal(dailyPoint(snapshot,"bond-statements","SPY",target),null);
  assert.equal(dailyPoint(snapshot,"market-statements","MARKET","2026-12-15"),null);
  assert.ok(dailyReleaseAfter(snapshot,market,"2026-12-10T23:59:59.999Z"));
  assert.ok(!dailyReleaseAfter(snapshot,market,"2026-12-11T00:00:00.000Z"));
  for(const s of ["MARKET","SPY","QQQ","DIA","IWM","TLT"] as const){
    const before=calculateConsensus(snapshot.signals.filter(r=>r.id!==sample.id),s,"daily",cutoff);
    assert.deepEqual(calculateConsensus(snapshot.signals,s,"daily",cutoff).families.map(f=>f.score),before.families.map(f=>f.score));
  }
  const wrong=structuredClone(snapshot);
  wrong.signals.at(-1)!.metrics[0].value++;
  assert.throws(()=>validateSnapshot(wrong));
  assert.equal(listedIncomeInput(wrong,"SPY",prior,open),null);
  assert.equal(listedIncomeInput({...snapshot,signals:[sample,sample]},"SPY",prior,open),null);
  assert.equal(listedIncomeInput({...snapshot,issuedAt:open},"SPY",prior,open),null);
  assert.equal(listedIncomeInput({...snapshot,cutoff:indexAt},"SPY",prior,open),null);
});

test("one vote per issuer and a minimum of three qualifying reports, with zero reserved for a measured tie",async()=>{
  for (const edit of [{higher:0,quarterly:0},{annual:3},{screened:3},{candidates:25},{indexAt:open},{unchanged:-1}]){
    assert.throws(()=>listedIncomeSignal({...valid,...edit},"b".repeat(64)));
  }
  const equal=listedIncomeSignal({...valid,higher:2,lower:2,unchanged:0},"b".repeat(64));
  assert.equal(listedIncomeInput(await issue([equal]),"TLT",prior,open)?.candidate,0);
});

function packet(){
  const docs=new Map<string,unknown>(),rows:object[]=[];
  for(let i=0;i<11;i++){
    const cik=String(1101+i), full=cik.padStart(10,"0"),acc=full+"-26-123456",form=i===2||i===6?"10-K":"10-Q";
    const add=(formType:string,id:string)=>rows.push({cik,dateFiled:"20261211",companyName:"Example "+i,formType,
      fileName:"edgar/data/"+cik+"/"+id+".txt"});
    add(form,acc);
    if(i===9){ add("10-Q/A",full+"-26-123457");continue; }
    const end="2026-10-31";
    const recent={accessionNumber:[acc],reportDate:[end],filingDate:[prior],form:[form],primaryDocument:["report.htm"],
      isXBRL:[1],acceptanceDateTime:[i===3?"2026-12-11T14:30:00.000Z":"2026-12-11T21:35:00.000Z"]};
    if(i===10){
      // A second original filed on a later day cannot generate a second observation.
      for (const a of Object.values(recent))a.push(a[0] as never);
      recent.accessionNumber[1]=full+"-26-123455";
      recent.filingDate[1]="2026-12-10";
      recent.acceptanceDateTime[1]="2026-12-10T19:00:00.000Z";
    }
    docs.set("https://data.sec.gov/submissions/CIK"+full+".json",
      {cik,entityType:i===5?"investment":"operating",sic:"1234",exchanges:[i===4?"OTC":"Nasdaq"],tickers:["EXA"],filings:{recent}});
    if([3,4,5,10].includes(i)) continue;
    const common={accn:acc,form,filed:prior,fy:2026,fp:form==="10-K"?"FY":"Q3"};
    const usd=[{...common,start:form==="10-K"?"2025-11-01":"2026-08-01",end,val:i===0?-200:i===1?-400:50},
      {...common,start:form==="10-K"?(i===6?"2024-10-25":"2024-11-01"):"2025-08-01",
        end:"2025-10-31",val:i===2?50:-300}];
    if(i===7)usd.push({...usd[0],val:12});
    if(i===8)usd[1].accn=full+"-25-123456";
    docs.set("https://data.sec.gov/api/xbrl/companyconcept/CIK"+full+"/us-gaap/NetIncomeLoss.json",
      {cik,tag:"NetIncomeLoss",taxonomy:"us-gaap",units:{USD:usd}});
  }
  docs.set(iwmIndexUrl(prior),rows);
  return docs;
}
test("dated EDGAR capture rejects duplicate, amended, early, unrelated and non-comparable filings, then replays offline", async t=>{
  const root=await mkdtemp(join(tmpdir(),"sec-income-"));
  try {
    const docs=packet(), calls:string[]=[];
    t.mock.timers.enable({apis:["Date"], now:Date.parse(cutoff)});
    t.mock.method(globalThis,"fetch",async(url:string,init:RequestInit)=>{
      assert.equal(init.redirect,"error");
      calls.push(url); assert.ok(docs.has(url));
      return new Response(JSON.stringify(docs.get(url)),{headers:{"Last-Modified":new Date(indexAt).toUTCString()}});
    });
    assert.deepEqual(await loadListedIncome(root,cutoff),[]);
    const stats=await prepareListedIncome(root);
    assert.deepEqual(stats,{prior,target,receivedAt:cutoff,status:"verified",candidates:10,screened:10,verified:3,
      quarterly:2,annual:1,documents:docs.size,excluded:{period:3,issuer:1,listing:1,timing:1,repeat:1}});
    assert.deepEqual(await prepareListedIncome(root),stats);
    const rows=await loadListedIncome(root,cutoff);
    assert.deepEqual(rows[0].metrics.map(m=>m.value),[1,1,1,2,1,10,10]);
    assert.equal(calls.length,docs.size);
    const original=await issue(rows);
    const prepared=await listedIncomeStatus(root,await issue([]),cutoff);
    assert.match(renderListedReports(prepared),/Prepared for review/);
    const present=await listedIncomeStatus(root,original,cutoff);
    assert.match(renderListedReports(present),/Matched to this issue/);
    assert.match(renderListedReports(present),/1 for repeated filing/);
    await verifyDailyPoint(root,original,dailyPoint(original,"market-statements","MARKET",target)!);
    assert.deepEqual(await loadListedIncome(root,"2026-12-15T12:30:00.000Z"),[]);
    await assert.rejects(verifyListedIncomeOriginals(root,rows,indexAt));
    const dir=join(root,".consensus","private-sec-income-breadth","v1");
    const manifest=JSON.parse(await readFile(join(dir,target+".json"),"utf8"));
    await writeFile(join(dir,manifest.documents.at(-1).sha256+".json"),'"dGFtcGVy"');
    await assert.rejects(verifyListedIncomeOriginals(root,rows,cutoff));
    assert.equal((await listedIncomeStatus(root,original,cutoff))?.state,"review");
    assert.equal(calls.length,docs.size);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("broken source never produces a smaller sample or a replacement from beyond the screen",async t=>{
  const root=await mkdtemp(join(tmpdir(),"sec-incomplete-"));
  try {
    const docs=packet();
    t.mock.timers.enable({apis:["Date"],now:Date.parse(cutoff)});
    t.mock.method(globalThis,"fetch",async(url:string)=>url===iwmIndexUrl(prior)
      ?new Response(JSON.stringify(docs.get(url)),{headers:{"Last-Modified":new Date(indexAt).toUTCString()}})
      :new Response(null,{status:429}));
    await assert.rejects(prepareListedIncome(root),/429/);
    assert.deepEqual(await loadListedIncome(root,cutoff),[]);
  } finally {await rm(root,{recursive:true,force:true});}
});
