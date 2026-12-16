import test from "node:test";
import assert from "node:assert/strict";
import { EMPIRE_ID, empireDates, empireRows, includeEmpireSurvey, validateEmpireSource, verifyEmpireSurvey } from "../lib/empire-survey-editorial.ts";
import { assertPublicURL, type EditorialEvidence, type EditorialSource } from "../scripts/collect-editorial-evidence.ts";
import { validateEditorialPublication } from "../scripts/publish-editorial-brief.ts";

const path = "/medialibrary/media/survey/empire/";
const site = "https://www.newyorkfed.org";
const pdf = path+"empire2026/2026_01_empire-state-manufacturing-survey.pdf";
const series = path+"data/esms_seasonallyadjusted_diffusion.csv";
const window = "Survey responses were collected between January 2 and January 9.";
const calendar = '<div>15 <a href="'+pdf+'"> report&nbsp;</a></div>';
const html = '<div id="tabs-1">'+window+' <a href="'+pdf+'">Download the full report</a></div>'+
  '<div id="tabs-2">'+calendar+'</div><div id="tabs-3"><a href="'+series+'">csv</a></div>';
const dates = { start:"2026-01-02",end:"2026-01-09",released:"2026-01-15" };
const fields = ["General Business Conditions","New Orders","Shipments","Unfilled Orders","Delivery Time","Inventories",
  "Prices Paid","Prices Received","Number of Employees","Average Employee Workweek","Supply Availability"];
const sections = fields.map((name,i)=>name+" Percent Reporting Higher Lower Index "+
  "50 Dec 10.0 15.0 -5.0 25 Jan 20.0 18.0 "+i+".0 Change "+(i+5)+".0 ");
const page = (p:number)=>"Empire State Manufacturing Survey Current Indicators"+(p===3?", continued":"")+
  " Change from Preceding Month "+(p===3 ? sections.slice(6) : sections.slice(0,6)).join("")+
  "Federal Reserve Bank of New York January 2026 "+p;
const layout = [window,page(2),page(3),"Forward-Looking Indicators "+sections.join("")].join("\f");
const header = "surveyDate,GACDISA,NOCDISA,SHCDISA,UOCDISA,DTCDISA,IVCDISA,PPCDISA,PRCDISA,NECDISA,AWCDISA,ASCDISA,GAFDISA,NOFDISA,SHFDISA,UOFDISA,DTFDISA,IVFDISA,PPFDISA,PRFDISA,NEFDISA,AWFDISA,CEFDISA,ASFDISA";
const table = [header,"2025-12-31"+",-5.0".repeat(23),"2026-01-31"+fields.map((_,i)=>","+i+".0").join("")+",40.0".repeat(12)].join("\r\n");
const rows = empireRows(layout,table,dates);
const source: EditorialSource = {id:EMPIRE_ID,kind:"empire_state",status:"ok",url:site+pdf,retrievalUrl:site+"/survey/empire/empiresurvey_overview",
  retrievedAt:"2026-01-15T13:34:00.000Z",observationDates:[dates.end],
  title:"Empire State Manufacturing Survey · 2026-01. © 2026 Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org.",
  data:{...dates,sha256:"e".repeat(64),series:site+series}};
const blank: EditorialEvidence = {schemaVersion:1,scope:"market",collectedAt:"2026-01-15T13:32:00.000Z",limitations:[],sources:[]};

test("the linked issue supplies the calendar day independently of fieldwork and file period",()=>{
  assert.deepEqual(empireDates("<!--"+calendar+"-->"+html),dates);
  for (const changed of [html.replace(calendar,""),html.replace(calendar,calendar+calendar),html.replace("January 9","February 9"),
    html.replace("2026_01","2026_02"),html.replace(series,"other")]) assert.throws(()=>empireDates(changed));
});
test("compare 22 current indexes across the year boundary, ignoring forecasts and chart axis labels",()=>{
  assert.equal(rows.length,11);
  assert.deepEqual(rows[0],{field:fields[0],previous:-5,current:0,change:5});
  assert.deepEqual(rows.at(-1),{field:fields[10],previous:-5,current:10,change:15});
  assert.deepEqual(empireRows(layout,table.replaceAll(",40.0",",80.0"),dates),rows);
});
test("reject missing, duplicate, revised, stale, mislabeled or swapped columns and reports",()=>{
  for (const t of [table.replace("2025-12-31","2025-11-30"),table.replace("GACDISA,NOCDISA","NOCDISA,GACDISA"),
    table.replace("7.0,8.0","7.0,7.9"),table.replace("-5.0","-5.1"),table.replace("10.0","ND"),
    table+"\n"+table.split("\n").at(-1),table.replace("01-31","01-30")]) assert.throws(()=>empireRows(layout,t,dates));
  for (const l of [layout.replace("January 2 ","January 1 "),layout.replace("Prices Received","Prices Paid"),
    layout.replace("Current Indicators","Forward-Looking Indicators"),layout.replace("January 2026 3","January 2025 3"),
    layout.replace("Jan 20.0","Feb 20.0"),layout.replace(sections[0],sections[0]+sections[0])]) assert.throws(()=>empireRows(l,table,dates));
});
test("only the canonical attributed survey URLs and timely dates may enter the publisher",()=>{
  validateEmpireSource(source);
  for (const u of [source.url,source.retrievalUrl,site+series]) assert.equal(assertPublicURL(u),u);
  for (const u of [site,source.url+"?a=2",source.url.replace("2026_01","2025_01"),source.url.replace("2026_01","2026_13")])
    assert.throws(()=>assertPublicURL(u));
  for (const s of [{...source,title:"Unattributed"},{...source,observationDates:[dates.released]},
    {...source,retrievedAt:"2026-01-15T13:29:59.999Z"},{...source,retrievedAt:"2026-01-24T00:00:00.000Z"},
    {...source,id:"OTHER"},{...source,data:{...dates,raw:rows,sha256:"e".repeat(64)}}]) assert.throws(()=>validateEmpireSource(s));
});
test("keep original evidence immutable and require the private capture even for a check",async()=>{
  const evidence = includeEmpireSurvey(blank,{source,rows});
  assert.equal(blank.sources.length,0);
  assert.equal(evidence.collectedAt,source.retrievedAt);
  assert.deepEqual(evidence.sources[0].observationDates,[dates.end]);
  assert.ok(!JSON.stringify(evidence).includes(fields[0]));
  assert.equal(includeEmpireSurvey(blank,null),blank);
  assert.throws(()=>includeEmpireSurvey(evidence,{source,rows}));
  assert.equal(await verifyEmpireSurvey(".",blank),null);
  await assert.rejects(verifyEmpireSurvey("tests/fixtures/missing-empire-root",evidence),/ENOENT/);
});
test("citations preserve the New York Fed attribution and separate the issue clock",()=>{
  const evidence = includeEmpireSurvey(blank,{source,rows});
  const {id,title,url} = source;
  const candidate = {status:"ok",scope:"market",createdAt:"2026-01-15T14:01:00.000Z",message:"New regional evidence.",
    data:{headline:"Local manufacturing",summary:"Check the response window.",bull:[{text:"A change in breadth.",sourceIds:[id]}],
      bear:[],watch:[],limitations:["One state only."]},sources:[{id,title,url}]};
  const at = Date.parse(candidate.createdAt);
  assert.deepEqual(validateEditorialPublication(candidate,evidence,at).brief.sources,candidate.sources);
  assert.throws(()=>validateEditorialPublication({...candidate,sources:[{id,title:"Survey",url}]},evidence,at),/attributed/);
});
