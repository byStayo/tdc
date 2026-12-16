import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {savingsAPI,savingsDates,savingsId,savingsInput,savingsSignal,savingsWindow,statementPDF} from "../lib/consensus/treasury-savings-point.ts";
import {collectSavings,loadSavings,readSavingsTable,readSavingsPDF,verifySavingsOriginals} from "../lib/consensus/treasury-savings-source.ts";
import {safeURL} from "../lib/consensus/public-source.ts";
import {applyScoringPolicy} from "../lib/consensus/engines/v2.ts";
import {freezeConsensus} from "../lib/consensus/as-issued.ts";
import {validateSnapshot} from "../lib/consensus/history.ts";
import {dailyPoint,dailyReleaseAfter} from "../lib/consensus/daily-rule-features.ts";
import {verifyDailyPoint} from "../lib/consensus/daily-rule-trials.ts";
import type {Signal,Snapshot} from "../lib/consensus/types.ts";

const at="2026-12-13T12:01:00.000Z",modified="2026-12-11T20:59:00.000Z";
const w=savingsWindow(at)!,prior=w.prior.session,target=w.target.session;
const series=w.dates.map((date,i)=>({date,value:[13,10,9,5,14,11][i]}));
const signal=(last=11)=>savingsSignal(series.map((p,i)=>i===5?{...p,value:last}:p),modified,at,"d".repeat(64));
const api=savingsAPI(w.dates[0],w.dates[5]);
function table(){
  return {meta:{count:6,"total-count":6,"total-pages":1},data:series.map(({date,value})=>({
    record_date:date,table_nbr:"IIIA",table_nm:"Public Debt Transactions",transaction_type:"Issues",
    security_market:"Nonmarketable",security_type:"United States Savings Securities",security_type_desc:"Cash Issue Price",
    transaction_today_amt:String(value),transaction_mtd_amt:"145",transaction_fytd_amt:"1465",
  }))};
}
const stamp=(d:string)=>new Date(d).toLocaleDateString("en-US",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});
function text(date:string,v:number){
  return ["DAILY TREASURY STATEMENT","Cash and debt operations of the United States Treasury",stamp(date),
    "(Detail, rounded in millions, may not add to totals)","TABLE IIIA - Public Debt Transactions",
    "Issues Today month year Redemptions Today month year","United States Savings Securities: Foreign Series 0 0 0",
    "Cash Issue Price "+v+" 145 1,465 State and Local Series 200 300 4,500","Interest Increment 1 424 1,330 Other 0 0 0"].join("\n");
}
async function snapshot(row:Signal){
  const old:Snapshot=JSON.parse(await readFile("public/consensus/2026-12-13T05-19-25-787Z.json","utf8"));
  return freezeConsensus(applyScoringPolicy({...old,cutoff:at,issuedAt:at,id:at.replace(/[:.]/g,"-"),
    consensus:undefined,forecasts:undefined,signals:[...old.signals,row],sourcesAttempted:old.sourcesAttempted+1}));
}

test("the bank-day report is distinct from the publication day and the opening",()=>{
  assert.deepEqual(w.dates,["2026-12-03","2026-12-04","2026-12-07","2026-12-08","2026-12-09","2026-12-10"]);
  assert.equal(savingsDates("2026-11-11"),null);
  assert.equal(savingsDates("2026-11-12")?.at(-1),"2026-11-10");
  assert.equal(savingsDates("2026-07-06")?.at(-1),"2026-07-03");
  assert.equal(savingsDates("2027-06-21")?.at(-1),"2027-06-18");
  assert.deepEqual(savingsDates("2028-01-06"),["2027-12-29","2027-12-30","2027-12-31","2028-01-03","2028-01-04","2028-01-05"]);
  assert.equal(savingsWindow("2026-12-11T20:59:59.999Z"),null);
  assert.equal(savingsWindow("2026-12-14T14:30:00.000Z"),null);
  assert.equal(savingsWindow("2026-11-30T12:00:00.000Z"),null);
  assert.equal(safeURL(api),api);
  assert.throws(()=>safeURL(api+"&fields=any"));
  assert.throws(()=>safeURL(api.replace("Issue","Other")));
  assert.throws(()=>safeURL(statementPDF(prior)+"?access=other"));
  assert.throws(()=>savingsSignal(series,"2026-12-10T20:59:00.000Z",at,"b".repeat(64)));
});

test("K.8 bank holidays through 2030 do not add any unconfirmed equity sessions",()=>{
  // Saturday holidays leave the prior Reserve Bank Friday open.
  assert.equal(savingsDates("2027-12-27")?.at(-1),"2027-12-24");
  assert.equal(savingsDates("2028-01-03")?.at(-1),"2027-12-31");
  assert.equal(savingsDates("2028-11-13")?.at(-1),"2028-11-10");
  // Veterans Day 2029 is Sunday, so Monday is a bank holiday.
  assert.equal(savingsDates("2029-11-13")?.at(-1),"2029-11-09");
  for (const holiday of [
    "2028-01-17","2028-02-21","2028-05-29","2028-06-19","2028-07-04","2028-09-04",
    "2028-10-09","2028-11-23","2028-12-25",
    "2029-01-01","2029-01-15","2029-02-19","2029-05-28","2029-06-19","2029-07-04",
    "2029-09-03","2029-10-08","2029-11-12","2029-11-22","2029-12-25",
    "2030-01-01","2030-01-21","2030-02-18","2030-05-27","2030-06-19","2030-07-04",
    "2030-09-02","2030-10-14","2030-11-11","2030-11-28","2030-12-25",
  ])assert.equal(savingsDates(holiday),null,holiday);
  assert.equal(savingsDates("2030-12-31")?.at(-1),"2030-12-30");
  assert.equal(savingsDates("2031-01-02"),null);
  assert.equal(savingsDates("2028-02-30"),null);
  assert.equal(savingsDates("2028-03-01")?.at(-1),"2028-02-29");
  assert.equal(savingsWindow("2028-01-03T13:00:00.000Z")?.dates.at(-1),"2027-12-30");
  assert.equal(savingsWindow("2028-01-04T13:00:00.000Z")?.dates.at(-1),"2027-12-31");
  assert.equal(savingsWindow("2027-11-29T13:00:00.000Z"),null);
  assert.equal(savingsWindow("2028-11-27T13:00:00.000Z"),null);
  assert.equal(savingsWindow("2029-05-11T13:00:00.000Z"),null);
});
test("the API and statement must both say cash issue price for the date and the right place in Table IIIA",()=>{
  const r=readSavingsTable(JSON.stringify(table()),w);
  assert.deepEqual(r[5],{date:"2026-12-10",amounts:[11,145,1465]});
  const pdf=text(w.dates[5],11);
  assert.deepEqual(readSavingsPDF(pdf,w.dates[5]),r[5].amounts);
  for(const [s,t] of [["Cash Issue Price","Interest Increment"],["IIIA","IIIB"],["11 145","11.1 145"],["millions","billions"],["2026","2027"]]){
    assert.throws(()=>readSavingsPDF(pdf.replace(s,t),w.dates[5]));
  }
  assert.throws(()=>readSavingsPDF(pdf+"\nCash Issue Price 11 145 1,465",w.dates[5]));
  for(const [s,t] of [["Issues","Redemptions"],["Cash Issue Price","Interest Increment"],["IIIA","IIIB"],
    ["2026-12-04","2026-12-03"],['"10"','"10.5"'],['"total-count":6','"total-count":7']]){
    assert.throws(()=>readSavingsTable(JSON.stringify(table()).replace(s,t),w));
  }
});

test("the same purchase statistic has separate hypotheses, no carry or automatic votes",async()=>{
  const s=await snapshot(signal());
  validateSnapshot(s);
  const p=dailyPoint(s,"market-savings","MARKET",target)!;
  assert.equal(p.candidate,-1);
  assert.equal(p.sourceDate,"2026-12-10");
  assert.equal(dailyPoint(s,"fund-savings","IWM",target)?.candidate,-1);
  assert.equal(dailyPoint(s,"bond-savings","TLT",target)?.candidate,1);
  assert.equal(dailyPoint(s,"fund-savings","TLT",target),null);
  assert.equal(dailyPoint(s,"fund-savings","IWM","2026-12-15"),null);
  assert.ok(dailyReleaseAfter(s,p,"2026-12-09T23:59:59.999Z"));
  assert.ok(!dailyReleaseAfter(s,p,"2026-12-10T00:00:00.000Z"));
  assert.equal(savingsInput(await snapshot(signal(10)),"TLT",prior,w.target.openAt)?.candidate,0);
  assert.equal(savingsInput(await snapshot(signal(8)),"DIA",prior,w.target.openAt)?.candidate,1);
  const row=s.signals.find(s=>s.id===savingsId)!;
  assert.deepEqual(row.scores,{daily:null,weekly:null,monthly:null});
  row.metrics[1].value++;
  assert.throws(()=>validateSnapshot(s));
});

// Small synthetic document to exercise the actual pdftotext path.
function pdf(body:string){
  const stream="BT /F1 9 Tf 20 725 Td 16 TL "+body.split("\n").map(s=>"("+s.replace(/[()]/g,"\\$&")+") Tj T*").join(" ")+" ET\n";
  const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    "<< /Length "+stream.length+" >>\nstream\n"+stream+"endstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let s="%PDF-1.5\n";const offsets:number[]=[];
  objects.forEach((o,i)=>{offsets.push(s.length);s+=i+1+" 0 obj\n"+o+"\nendobj\n";});
  const start=s.length;
  return s+"xref\n0 6\n0000000000 65535 f \n"+offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+start+"\n%%EOF\n";
}

test("acquisition checks each PDF against the API and requires every original on offline replay",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const root=await mkdtemp(join(tmpdir(),"dts-capture-"));
  try{
    let calls=0,wrong=true;
    const read=async(url:string)=>{
      calls++;
      if(url===api)return new Response(JSON.stringify(table()),{headers:{"Content-Type":"application/json"}});
      const i=w.dates.findIndex(d=>statementPDF(d)===url);assert.ok(i>=0);
      const report=pdf(text(w.dates[i],series[i].value+Number(wrong&&i===0)));
      const modified=new Date((w.dates[i+1]??prior)+"T20:59:00.000Z").toUTCString();
      return new Response(report,{headers:{"Content-Type":"application/pdf","Last-Modified":modified}});
    };
    await assert.rejects(collectSavings(root,read));
    assert.equal(await loadSavings(root,at),null);
    wrong=false;
    assert.equal((await collectSavings(root,read)).status,"checked");
    assert.equal((await collectSavings(root,read)).requests,0);
    assert.equal(calls,14);
    const row=(await loadSavings(root,at))!;
    const s=await snapshot(row);
    await verifyDailyPoint(root,s,dailyPoint(s,"bond-savings","TLT",target)!);
    assert.equal(await loadSavings(root,"2026-12-15T11:00:00.000Z"),null);
    const file=join(root,".consensus/private-treasury-savings/v1","statement-2026-12-07.json");
    await writeFile(file,JSON.stringify({...JSON.parse(await readFile(file,"utf8")),modifiedAt:modified}));
    await assert.rejects(verifySavingsOriginals(root,[row],at));
    assert.equal(calls,14);
  }finally{await rm(root,{recursive:true,force:true});}
});
