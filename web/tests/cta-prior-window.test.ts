import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { parseCtaCorrectionReport, parsePriorArchive } from "../lib/consensus/cta-reference.ts";
import { correctionFile } from "../lib/consensus/cta-correction-source.ts";
import { priorSessionMap, reviewCtaWindow } from "../lib/consensus/cta-prior-window.ts";

const day="2026-12-14", now=Date.parse("2026-12-15T13:00:00.000Z");
const header="Msg Cat/Type,ParticipandID,TransTime,SeqNum,Symbol,instrumentType,saleCondition,tradePrice,tradeVolume,saleDays,stopStockInd,tradeThroughExemptInd,shortSaleRestrictionInd,priorDay/Time,trfId,origSaleCondition,origTradePrice,origTradeVolume,origSaleDays,origStopStockInd,origTradeThroughExemptInd,origShortSaleRestrictionInd,origPriorDay,cancelErrorAction";
function entry(id:number,at:string,orig="",sym="SPY",cancel=false) {
  return [orig?"PriorDayTradeCorr":cancel?"PriorDayTradeCancel":"PriorDayTrade","ARCA","_08:01:45.123","_"+id,sym,"Equity","","100.32","2","","","","",at,
    "","","","","","","","",orig,cancel?"1":""].join(",");
}
function sample(rows:string[]) {
  return ["Mon Dec 14 21:25:31 EDT 2026 prod",header,...rows,"total "+rows.length,""].join("\r\n");
}
const older="_12/10/2026 10:00:00",late="_12/11/2026 16:11:07";
const simple=sample([entry(1,late),entry(2,"_12/10/2026 17:00:00","","DIA")]);
function reply(csv:string) { return new Response(csv,{headers:{"content-length":String(Buffer.byteLength(csv))}}); }
async function* split(body:string) {
  const b=Buffer.from(body);
  for(let i=0;i<b.length;i+=7) yield b.subarray(i,i+7);
}

test("both affected sessions count, with no duplicates within a session or prices in the report",async()=>{
  const input=sample([entry(1,late,older),entry(2,older,older,"IWM"),entry(3,late,"","DIA",true),
    entry(4,"_11/27/2026 13:00:00.001"),entry(5,"_11/27/2026 13:00:00"),entry(6,late,"","OTHER")]);
  const parsed=await parsePriorArchive(split(input),day);
  assert.deepEqual(parsed,parseCtaCorrectionReport(Buffer.from(input),day,"PRIORDAY"));
  const map=priorSessionMap(parsed);
  assert.equal(map.messages,5);
  assert.deepEqual(map.days.map(x=>[x.day,...x.funds.map(f=>[f.fund,f.reports,f.regularHours])]),[
    ["2026-11-27",["SPY",2,1]],["2026-12-10",["SPY",1,1],["IWM",1,1]],
    ["2026-12-11",["SPY",1,0],["DIA",1,0]]]);
  assert.doesNotMatch(JSON.stringify(map),/ARCA|100\.32|08:01|_12|_11/);
});

test("check both conditions for corrected auction notices after hours",async()=>{
  for(const code of ["9","M","O","Q","6"]){
    const fields=entry(1,late,"_12/10/2026 18:05:00").split(",");
    fields[15]=" "+code;
    const map=priorSessionMap(await parsePriorArchive(split(sample([fields.join(",")])),day));
    assert.equal(map.messages,1);
    assert.deepEqual(map.days.map(d=>[d.day,d.funds[0].changes,d.funds[0].regularHours,d.funds[0].auctionFlags]),[
      ["2026-12-10",1,0,1],["2026-12-11",1,0,1]]);
  }
});

test("streaming refuses wrong date, extra rows, invalid non-target lines and duplicate targets",async()=>{
  for(const s of [simple.replace("Dec 14","Dec 13"),simple.replace("total 2","total 60"),
    simple.split("total ")[0],simple+"\r\n",simple+"X",sample(["unrelated,short"]),
    sample([entry(1,late),entry(1,late)]),simple.replace("Symbol","SYMBOL"),"Z".repeat(4100)])
    await assert.rejects(parsePriorArchive(split(s),day));
  assert.deepEqual(await parsePriorArchive(split(simple.slice(0,-2)),day),
    parseCtaCorrectionReport(Buffer.from(simple.slice(0,-2)),day,"PRIORDAY"));
});

test("weekday makes one request and replays the original, sealed coverage refuses lost and changed sources",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const root=await mkdtemp(join(tmpdir(),"prior-window-"));
  try {
    const dir=join(root,".consensus/private-cta-corrections"),path=join(dir,"20261214-PRIORDAY.csv.gz");
    let calls=0;
    const get=async(url:Parameters<typeof fetch>[0])=>{
      calls++;
      assert.equal(url,"https://ftp.nyse.com/cts_summary_files/CTA.Summary.PRIORDAY.20261214.csv");
      return reply(simple);
    };
    const initial=await reviewCtaWindow(root,"latest",day,get);
    assert.equal(initial.messages,2);
    assert.equal(initial.status,"checked");
    assert.equal(initial.expected,1);
    assert.equal((await reviewCtaWindow(root,"latest",day,get)).requests,0);
    const historical=await reviewCtaWindow(root,"offline",day,get);
    assert.equal(historical.expected,28);
    assert.equal(historical.checked,1);
    assert.equal(historical.status,"incomplete");
    assert.equal(historical.missing.length,27);
    assert(!historical.missing.includes("2026-11-26"));
    const saved=await readFile(path);
    await writeFile(path,gzipSync(simple.replace("100.32","110.91")));
    assert.deepEqual((await reviewCtaWindow(root,"latest",day,get)).failed,[day]);
    await assert.rejects(correctionFile(dir,day,"PRIORDAY",get),/original changed/);
    await writeFile(path,saved);
    assert.equal((await reviewCtaWindow(root,"latest",day,get)).status,"checked");
    await unlink(path);
    await assert.rejects(correctionFile(dir,day,"PRIORDAY",get),/Missing sealed/);
    assert.equal((await reviewCtaWindow(root,"latest",day,get)).status,"review");
    assert.equal(calls,1);
    await assert.rejects(reviewCtaWindow(root,"latest","2026-12-11",get));
    await assert.rejects(reviewCtaWindow(root,"fill","2026-12-15",get));
  } finally {await rm(root,{recursive:true,force:true});}
});

test("partial transport never becomes a source, an older regular trade prompts review",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const root=await mkdtemp(join(tmpdir(),"prior-window-"));
  try{
    for(const failure of [()=>new Response(simple,{status:206}),()=>new Response(simple,{headers:{"content-length":"146000000"}}),
      ()=>new Response(simple,{headers:{"content-length":String(simple.length+1)}}),()=>reply(simple.replace("total 2","total 3"))]){
      const r=await reviewCtaWindow(root,"latest",day,async()=>failure());
      assert.equal(r.status,"review");
      assert.deepEqual(await readdir(join(root,".consensus/private-cta-corrections")),[]);
    }
    const r=await reviewCtaWindow(root,"latest",day,async()=>reply(sample([entry(1,older)])));
    assert.equal(r.status,"review");
    assert.equal(r.affected[0].day,"2026-12-10");
    assert.equal(r.settlements,0);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("classify volume-only conditions on both legs without losing the time and auction flags",async()=>{
  const codes=[
    ["7 V","",true], ["UB","",true], ["UI","",true], [" B ","",true],
    ["UB","7 V",true], ["","",false], ["","V",false], ["7 V","",false],
    ["M","7 V",false], ["V","9",false], ["8I","",false],["V X","",false],
    ["7  V I","",false], ["I?","",false], ["R","  ",false],
    // The negative modifier takes precedence over conditional Z, on each leg.
    ["ZB","",true],["ZI","",true],["7ZV","",true],["ZB","7ZV",true],
    ["Z","",false],["ZB","Z",false],["Z","ZI",false],["OZI","",false],
    ["BZ","",false],["Z B","",false],["ZIZ","",false],["ZZI","",false],
    ["7U","",false],["II","",false],["CR","",false],["U7V","",false],
    ["R ZI","",true],["7Z","",true],["T7","",false],["IZ","",false],
  ] as const;
  for(const [i,[condition,original,volume]] of codes.entries()){
    const correction=!!original||i===7;
    const fields=entry(i+1,older,correction?older:"","IWM",!correction).split(",");
    fields[6]=condition;
    fields[15]=original;
    const map=priorSessionMap(await parsePriorArchive(split(sample([fields.join(",")])),day));
    const f=map.days[0].funds[0];
    assert.equal(f.regularHours,1);
    assert.equal(f.changes,1);
    assert.equal(f.flagged,1);
    assert.equal(f.volumeOnly,Number(volume),"case "+i);
  }
});

test("weekly review counts one flag per fund and date per message even at a calendar boundary",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const root=await mkdtemp(join(tmpdir(),"cta-conditions-"));
  try{
    const rows=[entry(1,"_12/13/2026 20:00:00"),entry(2,older,"","IWM",true),
      entry(3,late),entry(4,older,older,"DIA")].map((r,i)=>{
      const f=r.split(",");
      f[6]=["UB","7 V","UI","9"][i];
      if(i===3)f[15]="B";
      return f.join(",");
    });
    const check=await reviewCtaWindow(root,"latest",day,async()=>reply(sample(rows)));
    assert.equal(check.status,"review");
    assert.equal(check.affected.length,2);
    assert.deepEqual(check.conditionChecks,{flagged:3,volumeOnly:2,inspect:1});
    assert.equal(check.settlements,0);
    assert.equal(check.affected[0].funds.at(-1)?.auctionFlags,1);
    assert.equal(check.affected[1].status,"calendar_review");
  }finally{await rm(root,{recursive:true,force:true});}
});
