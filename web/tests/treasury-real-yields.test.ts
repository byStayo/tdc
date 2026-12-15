import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { collectTreasuryCurve } from "../lib/treasury-curve-editorial.ts";
import { includeLongRates,validateLongRates,verifyLongRates } from "../lib/treasury-long-editorial.ts";
import { assertPublicURL, type EditorialEvidence } from "../scripts/collect-editorial-evidence.ts";
import { publishEditorialBrief,validateEditorialPublication } from "../scripts/publish-editorial-brief.ts";
import type { Fetcher } from "../lib/consensus/public-source.ts";
import {
  REAL_YIELDS_ID, realYieldDates, validateRealYields,
} from "../lib/consensus/treasury-real-yields.ts";
import {
  collectRealYields, loadRealYields, verifyRealYieldOriginals,
} from "../lib/consensus/treasury-real-yields-source.ts";

const today = "2027-01-05T12:30:00.000Z";
const dec = [1,2,3,4,7,8,9,10,11,14,15,16,17,18,21,22,23,24,28,29,30,31]
  .map(d => "2026-12-" + String(d).padStart(2,"0"));
const days = [...dec.slice(-5), "2027-01-04"];
const bp = [
  [542,313,537,326],[541,312,537,324],[542,311,538,324],
  [535,304,531,317],[535,304,530,318],[530,303,526,317],
];
const pct = (bp:number) => (bp/100).toFixed(2);

function xml(real:boolean, month:string) {
  const title = real ? "DailyTreasuryRealYieldCurveRateData" : "DailyTreasuryYieldCurveRateData";
  const name = real ? "daily_treasury_real_yield_curve" : "daily_treasury_yield_curve";
  const rows = month==="202612" ? dec : [days[5]];
  const entries = rows.map(date => {
    const values = bp[Math.max(days.indexOf(date),0)];
    const fields = [20,30].map((y,i) => {
      const tag = (real ? "TC_" : "BC_") + y + "YEAR";
      return `<d:${tag} m:type="Edm.Double">${pct(values[i*2+Number(real)])}</d:${tag}>`;
    }).join("");
    return `<entry><updated>${date}T21:00:00Z</updated><m:properties>` +
      `<d:NEW_DATE m:type="Edm.DateTime">${date}T00:00:00</d:NEW_DATE>${fields}</m:properties></entry>`;
  });
  return `<feed xmlns:d="http://schemas.microsoft.com/ado/2007/08/dataservices"><title type="text">${title}</title>` +
    `<id>https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml-item?data=${name}</id>` +
    entries.join("")+"</feed>";
}

const csv = [
  '"Unit:","Percent:_Per_Year","Percent:_Per_Year"',
  '"Multiplier:","1","1"',
  '"Unique Identifier: ","H15/H15/RIFLGFCY20_N.B","H15/H15/RIFLGFCY30_N.B"',
  '"Time Period","RIFLGFCY20_N.B","RIFLGFCY30_N.B"',
  ...days.slice(0,5).map((date,i) => [date,pct(bp[i][0]),pct(bp[i][2])].join(",")),
].join("\n");

function board(withHoliday=false) {
  const cols=withHoliday ? [1,2,3,4,5] : [0,1,2,3,4];
  const headers=cols.map((index,i) => {
    const date=index===5 ? "2027<br>Jan<br>1" : "2026<br>Dec<br>"+days[index].slice(-2);
    return `<th id="col${i+1}" class="colhead">${date}</th>`;
  });
  let out='<div class="dates">Release date: January 4, 2027</div><span class="tableunit">Yields in percent per annum</span>'+
    '<tr>'+headers.join("")+'</tr><tr><th id="curves">Treasury constant maturities</th></tr>';
  for (const [g,label] of ["Nominal","Inflation indexed"].entries()) {
    out+=`<tr><th id="g${g}" headers="instruments curves">${label} <a>footnote</a></th></tr>`;
    for (const [k,years] of [20,30].entries()) {
      const id="y"+years+"g"+g;
      out+=`<tr><th id="${id}" headers="instruments curves g${g}">${years}-year</th>`;
      for (const [i,index] of cols.entries()) {
        const value=index===5?"ND":pct(bp[index][2*k+g]);
        out+=`<td headers="rates curves g${g} ${id} col${i+1}">&nbsp;${value}&nbsp;</td>`;
      }
      out+="</tr>";
    }
  }
  return out;
}

type Original = "real"|"nominal"|"csv"|"board";
function source(edit:(type:Original, text:string)=>string=(_,text)=>text):Fetcher {
  return async url => {
    const u=new URL(url), month=u.searchParams.get("field_tdr_date_value_month");
    if (month) {
      assert.ok(["202612","202701"].includes(month));
      const real=url.includes("real_yield");
      return new Response(edit(real?"real":"nominal",xml(real,month)));
    }
    if (u.pathname==="/datadownload/Output.aspx") return new Response(edit("csv",csv));
    assert.equal(url,"https://www.federalreserve.gov/releases/h15/");
    return new Response(edit("board",board()));
  };
}

async function isolated(check:(root:string,receipt:string)=>Promise<void>) {
  const dir=await mkdtemp(join(tmpdir(),"tdc-real-yields-"));
  try { await check(dir,join(dir,".consensus/private-treasury-real-yields/v1/2027-01-04.json")); }
  finally { await rm(dir,{recursive:true}); }
}

test("The Treasury calendar distinguishes bond closures, half days, DST and the 6 p.m. deadline", () => {
  assert.deepEqual(realYieldDates(today), days);
  const latest=(at:string)=>realYieldDates(at)[5];
  assert.equal(latest("2026-01-02T22:59:59.999Z"),"2025-12-31");
  assert.equal(latest("2026-01-02T23:00:00.000Z"),"2026-01-02");
  assert.equal(latest("2026-04-03T21:59:59.999Z"),"2026-04-02");
  assert.equal(latest("2026-04-03T22:00:00.000Z"),"2026-04-03");
  assert.equal(latest("2026-07-06T12:30:00.000Z"),"2026-07-02");
  assert.equal(latest("2026-10-13T12:00:00.000Z"),"2026-10-09");
  assert.equal(latest("2026-11-12T12:00:00.000Z"),"2026-11-10");
  assert.equal(latest("2026-11-30T12:00:00.000Z"),"2026-11-27");
  assert.equal(latest("2027-03-29T12:00:00.000Z"),"2027-03-25");
  assert.equal(latest("2027-06-21T12:00:00.000Z"),"2027-06-17");
  assert.equal(latest("2027-12-27T12:00:00.000Z"),"2027-12-23");
  assert.throws(()=>realYieldDates("2028-01-04T12:00:00.000Z"),/calendar/);
});

test("Six sessions across New Year produce exact basis point changes and a replayable nonvoting TLT record",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(today)});
  await isolated(async(root,receipt)=>{
    let requests=0;
    const get=source((_,text)=>{ requests++; return text; });
    const s=await collectRealYields(root,get);
    assert.equal(s.id,REAL_YIELDS_ID);
    assert.deepEqual(s.instruments,["TLT"]);
    assert.deepEqual(s.directionalInstruments,[]);
    assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
    assert.equal(s.source.releasedAt,null);
    assert.equal(s.source.observedAt,"2027-01-04");
    assert.equal(s.source.retrievedAt,today);
    assert.deepEqual(s.metrics.slice(0,6).map(m=>m.value),[-12,-10,-11,-9,-2,-2]);
    assert.equal(s.metrics[14].value,5);
    assert.deepEqual(s.series.map(p=>p.date),days);
    assert.equal((await stat(receipt)).mode & 0o077,0);
    assert.deepEqual(await collectRealYields(root,get),s);
    assert.equal(requests,6);
    await verifyRealYieldOriginals(root,[s],today);
    validateRealYields([],today);
    assert.throws(()=>validateRealYields([s,s],today));
    assert.throws(()=>validateRealYields([{...s,instruments:["MARKET"]}],today));
    assert.throws(()=>validateRealYields([{...s,scores:{...s.scores,daily:0}}],today));
    const changed=structuredClone(s);
    changed.metrics[4].value++;
    assert.throws(()=>validateRealYields([changed],today));
    const intermediate=structuredClone(s);
    intermediate.series[2].value+=1;
    await assert.rejects(verifyRealYieldOriginals(root,[intermediate],today));
    await assert.rejects(loadRealYields(root,"2027-01-05T12:29:59.999Z"));
    assert.equal(await loadRealYields(root,"2027-01-05T23:00:00.000Z"),null);
    assert.throws(()=>validateRealYields([s],"2027-01-05T23:00:00.000Z"));
    const stored=JSON.parse(await readFile(receipt,"utf8"));
    stored.packet.documents[0].text+=" ";
    await writeFile(receipt,JSON.stringify(stored));
    await assert.rejects(collectRealYields(root,get));
    assert.equal(requests,6);
    stored.sha256=createHash("sha256").update(JSON.stringify(stored.packet)).digest("hex");
    await writeFile(receipt,JSON.stringify(stored));
    await assert.rejects(loadRealYields(root,today));
  });
});

test("Missing, misdated, rounded or conflicting originals cannot enter a Treasury receipt",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(today)});
  const cases:[Original,string,string][]=[
    ["nominal","2026-12-28T00","2026-12-29T00"],
    ["nominal","<entry>","<entry-test>"],
    ["nominal","5.30</d:BC_20YEAR>","5.301</d:BC_20YEAR>"],
    ["real","TC_30YEAR","BC_30YEAR"],
    ["real","2027-01-04T21","2027-01-05T15"],
    ["real","2027-01-04T00","2027-01-05T00"],
    ["real","<d:TC_20YEAR","<d:TC_20YEAR/><d:TC_20YEAR"],
    ["csv","RIFLGFCY20","RIFLGFCY30"],
    ["csv","Percent:_Per_Year","Index"],
    ["csv","5.35,5.30","ND,ND"],
    ["board","January 4","January 5"],
    ["board","2026<br>Dec<br>28","2026<br>Dec<br>27"],
    ["board","3.24","3.25"],
    ["board","Inflation indexed","Nominal"],
    ["board","y30g1 col3","y30g1 col4"],
  ];
  await isolated(async root=>{
    for (const [type,old,next] of cases) {
      let replace=false;
      const fetcher=source((k,text)=>{
        if (type!==k || !text.includes(old))return text;
        replace=true;
        return text.replace(old,next);
      });
      await assert.rejects(collectRealYields(root,fetcher),old);
      assert.ok(replace);
      assert.equal(await loadRealYields(root,today),null);
    }
  });
});

test("H.15 may have a holiday column, but it cannot have a price there or lose a scheduled pair",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(today)});
  await isolated(async root=>{
    await assert.rejects(collectRealYields(root,source((k,text)=>k==="board"?board(true).replace("ND","0.00"):text)));
    await assert.rejects(collectRealYields(root,source((k,text)=>k==="board"?board(true).replace("5.41","ND"):text)));
    const s=await collectRealYields(root,source((k,text)=>k==="board"?board(true):text));
    assert.equal(s.metrics[14].value,4);
    await verifyRealYieldOriginals(root,[s],today);
  });
});

async function annualEditorial(root:string) {
  const nominal=await collectTreasuryCurve(async url=>{
    const i=url.endsWith("2027") ? 5 : 4;
    const text='<feed xmlns:d="http://schemas.microsoft.com/ado/2007/08/dataservices">'+
      '<entry><m:properties><d:NEW_DATE>'+days[i]+'T00:00:00</d:NEW_DATE>'+
      '<d:BC_2YEAR>4.60</d:BC_2YEAR><d:BC_10YEAR>4.70</d:BC_10YEAR>'+
      '<d:BC_30YEAR>'+pct(bp[i][2])+'</d:BC_30YEAR></m:properties></entry></feed>';
    return {text,retrievedAt:today,sha256:createHash("sha256").update(text).digest("hex")};
  },root);
  assert.equal(nominal.status,"ok");
  const evidence:EditorialEvidence={schemaVersion:1,scope:"market",collectedAt:today,
    sources:[nominal],limitations:["Dated Treasury data."]};
  return evidence;
}

test("a dated long rate comparison requires both citations and the two matching annual observations",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(today)});
  await isolated(async root=>{
    const packet=await annualEditorial(root);
    assert.equal(await includeLongRates(root,packet,today),packet);
    await collectRealYields(root,source());
    const combined=await includeLongRates(root,packet,today);
    const long=validateLongRates(combined.sources)!;
    assert.equal(packet.sources.length,1);
    assert.equal(combined.sources.length,2);
    assert.deepEqual(long.observationDates,[...days].reverse());
    assert.ok(!/d:BC_|<feed|<td|<table/.test(JSON.stringify(long)));
    assert.equal(assertPublicURL(long.url),long.url);
    assert.throws(()=>assertPublicURL(long.url+"&other=1"));
    assert.throws(()=>assertPublicURL(long.retrievalUrl.replace("202701","202713")));
    assert.throws(()=>validateLongRates([long]));
    assert.throws(()=>validateLongRates([...combined.sources,long]));
    const rows=(long.data as {rows:{date:string;nominal30:number;real20:number}[]}).rows;
    assert.equal(rows[0].real20,bp[0][1]);
    assert.equal(rows[5].nominal30,bp[5][2]);
    for (const row of [rows[4],rows[5]]) {
      row.nominal30++;
      assert.throws(()=>validateLongRates(combined.sources));
      row.nominal30--;
    }
    await verifyLongRates(root,combined);
    const draft={scope:"market",createdAt:today,status:"ok",message:"Treasury report.",
      data:{headline:"Long Treasury yields",summary:"Quoted yields for two maturities.",bull:[],bear:[],
        watch:[{text:"Compare the two curves.",sourceIds:[long.id]}],limitations:["These are market benchmarks."]},
      sources:combined.sources.map(({id,title,url})=>({id,title,url}))};
    assert.throws(()=>validateEditorialPublication({...draft,sources:draft.sources.slice(1)},combined),/both Treasury/);
    validateEditorialPublication(draft,combined);
    const candidate=join(root,"draft.json"),proof=join(root,"proof.json");
    await writeFile(candidate,JSON.stringify(draft));
    await writeFile(proof,JSON.stringify(combined));
    const checked=await publishEditorialBrief(candidate,proof,{root,checkOnly:true});
    assert.equal(checked.published,false);
    rows[0].real20++;
    await writeFile(proof,JSON.stringify(combined));
    await assert.rejects(publishEditorialBrief(candidate,proof,{root,checkOnly:true}),/Long Treasury/);
    await assert.rejects(publishEditorialBrief(candidate,proof,{root}),/Long Treasury/);
    await assert.rejects(stat(checked.latest),{code:"ENOENT"});
  });
});
