import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {resolve} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {gzipSync,gunzipSync} from "node:zlib";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import type {PublicDocument} from "./calendars.ts";
import {collectPrivateFunds,latestPrivateFundWorkbook,privateFundSeries} from "./private-funds.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import type {Signal} from "./types.ts";

const method="sec-fund-statistics-pair-v1";
const directory=(root:string)=>resolve(root,".consensus/private-sec-funds-v1");
const sha=(value:Buffer|string)=>createHash("sha256").update(value).digest("hex");
const frequency="quarterly aggregate · SEC workbook and report";
const tables=[
  ["count","Table 1.1: Number of Funds"],
  ["gross","Table 2.1: Aggregate Private Fund Gross Asset Value (GAV) ($ Billions)"],
  ["net","Table 2.3: Aggregate Private Fund Net Asset Value (NAV) ($ Billions)"],
] as const;

export function matchingFundReport(html:string,workbook:string){
  const report=new URL(workbook.replace(/-supporting-data\.xlsx$/,".pdf"));
  if(!/^https:\/\/www\.sec\.gov\/files\/(?:investment\/)?private-funds-statistics-\d{4}-q[1-4]\.pdf$/.test(report.href))
    throw Error("Invalid SEC fund report path");
  const links=[...html.matchAll(/\bhref\s*=\s*["']([^"']+)["']/ig)].map(m=>m[1]);
  if(!links.includes(report.pathname)&&!links.includes(report.href))throw Error("Missing paired SEC report in directory");
  return report.href;
}

/** A date belongs to the reporting quarter. The PDF's filing cut-off and
 * the HTTP retrieval time are separate from that observation. */
export function checkFundReport(text:string,data:ReturnType<typeof privateFundSeries>){
  const lines=text.split(/\r?\n/).map(line=>line.trim().replace(/\s+/g," ")).filter(Boolean);
  const through=data.gross.at(-1)?.date;
  if(!through||!/^20\d{2}-(?:03-31|06-30|09-30|12-31)$/.test(through))throw Error("Expected a quarter end");
  const period=Number(through.slice(5,7))/3,year=Number(through.slice(0,4));
  const title="Form PF and Form ADV Data, "+["First","Second","Third","Fourth"][period-1]+" Calendar Quarter "+year;
  if(!lines.includes(title))throw Error("Different SEC report quarter");
  const quarters=Array.from({length:9},(_,i)=>{
    const q=year*4+period-1+i-8;
    return {title:Math.floor(q/4)+"Q"+(q%4+1),date:Math.floor(q/4)+["-03-31","-06-30","-09-30","-12-31"][q%4]};
  });
  const label="Fund Type "+quarters.map(q=>q.title).join(" ");
  for(const [kind,heading] of tables){
    const start=lines.indexOf(heading);
    if(start<0||lines.lastIndexOf(heading)!==start)throw Error("Missing or ambiguous Form PF table");
    const stop=lines.findIndex((line,i)=>i>start&&/^Table \d+\.\d+:/.test(line));
    if(stop<0)throw Error("Unbounded SEC table");
    const table=lines.slice(start+1,stop);
    const headers=table.filter(line=>line.startsWith("Fund Type "));
    const row=table.filter(line=>line.startsWith("Private Equity Fund "));
    if(headers.length!==1||headers[0]!==label||row.length!==1||table.indexOf(row[0])<table.indexOf(label))
      throw Error("Missing or ambiguous Form PF periods or private equity row");
    const numbers=row[0].slice("Private Equity Fund ".length).split(" ");
    if(numbers.length!==quarters.length)throw Error("Incomplete Form PF row");
    const points=data[kind].slice(-quarters.length);
    for(const [i,value] of numbers.entries()){
      const p=points[i];
      if(!/^(?:[1-9]\d{0,2})(?:,\d{3})*$/.test(value)||p?.date!==quarters[i].date||
          Number(value.replaceAll(",",""))!==p.value)throw Error("SEC fund PDF and workbook differ in "+kind);
    }
  }
}

function textOf(bytes:Buffer){
  if(bytes.length<800||bytes.length>2_000_000||bytes.subarray(0,5).toString()!=="%PDF-")
    throw Error("Missing Form PF report");
  return new Promise<string>((resolve,reject)=>{
    const child=execFile("pdftotext",["-f","1","-l","6","-layout","-","-"],
      {timeout:60_000,maxBuffer:160_000,encoding:"utf8"},(err,text,warnings)=>{
        if(err||warnings.trim())return reject(Error("Could not confirm the SEC report tables"));
        resolve(text);
      });
    child.stdin!.on("error",reject);
    child.stdin!.end(bytes);
  });
}

const pack=(input:Buffer,at:string)=>({sha256:sha(input),at,compressed:gzipSync(input).toString("base64")});
type Doc=ReturnType<typeof pack>;
type Pair={method:typeof method;page:Doc;book:Doc;pdf:Doc};
const key=(p:Pair)=>sha(JSON.stringify([method,p.book.sha256,p.pdf.sha256]));
function open(doc:Doc,until:string){
  if(!rangeInstant(doc.at)||doc.at>until||!doc.compressed||typeof doc.compressed!=="string"||doc.compressed.length>2_700_000)
    throw Error("Invalid private SEC receipt");
  const bytes=gunzipSync(Buffer.from(doc.compressed,"base64"),{maxOutputLength:2_000_000});
  if(sha(bytes)!==doc.sha256)throw Error("Changed SEC receipt");
  return bytes;
}

async function reproduce(pair:Pair,expected:string,cutoff:string):Promise<Signal>{
  if(!rangeInstant(cutoff)||!pair||pair.method!==method||key(pair)!==expected)throw Error("Invalid SEC report pair");
  const body=open(pair.pdf,cutoff),book=open(pair.book,pair.pdf.at);
  const page={text:open(pair.page,pair.book.at).toString("utf8"),retrievedAt:pair.page.at,sha256:pair.page.sha256};
  const url=latestPrivateFundWorkbook(page.text,page.retrievedAt);
  matchingFundReport(page.text,url);
  const reading=await collectPrivateFunds(async()=>page,async()=>new Response(new Uint8Array(book).buffer),()=>pair.book.at);
  if(reading.status!=="available"||reading.source.url!==url||reading.source.sha256!==pair.book.sha256)
    throw Error("Unable to reproduce the SEC workbook");
  checkFundReport(await textOf(body),privateFundSeries(book,pair.book.at));
  return {...reading,source:{...reading.source,frequency,retrievedAt:pair.pdf.at,sha256:expected},
    methodology:"The SEC’s current investment management directory links the workbook and report. We match nine quarters of fund counts, gross assets and net assets in tables 1.1, 2.1 and 2.3 across both documents. Assets are a quarterly measure of size."};
}

export async function confirmSecFundReport(root:string,
  input:{page:PublicDocument;bytes:Buffer;reading:Signal},fetcher:Fetcher,clock:()=>string){
  const {page,bytes,reading}=input;
  if(sha(page.text)!==page.sha256||sha(bytes)!==reading.source.sha256)
    throw Error("Changed SEC directory or workbook");
  const report=matchingFundReport(page.text,reading.source.url);
  const pdf=await publicBytes(report,fetcher,2_000_000,"application/pdf");
  const pair:Pair={method,page:pack(Buffer.from(page.text),page.retrievedAt),
    book:pack(bytes,reading.source.retrievedAt),pdf:pack(pdf.bytes,pdf.retrievedAt)};
  const id=key(pair),path=resolve(directory(root),id+".json"),at=clock();
  const prior=await readResearchReceipt<Pair>(path);
  if(prior)return reproduce(prior,id,at);
  const checked=await reproduce(pair,id,at);
  await durableDirectory(directory(root),0o700);
  await durableJSON(path,pair,true);
  return checked;
}

export async function verifySecFundReport(root:string,signals:Signal[],cutoff:string){
  for(const s of signals.filter(s=>s.id==="sec-private-equity-assets"&&s.status==="available")){
    if(s.source.frequency!==frequency||!s.source.sha256||!/^[a-f0-9]{64}$/.test(s.source.sha256))
      throw Error("The current SEC fund observation requires both originals");
    const pair=await readResearchReceipt<Pair>(resolve(directory(root),s.source.sha256+".json"));
    if(!pair)throw Error("Missing saved SEC workbook or report");
    const {collectionNote,...row}=s;
    if(!isDeepStrictEqual(row,await reproduce(pair,s.source.sha256,cutoff)))
      throw Error("SEC private equity differs from its original report");
  }
}
