import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {publicDate} from "../public-normalization.ts";
import {filingUrl,itemNames,checkFilingData,type FilingEvent,type FilingDetails} from "./filing-events.ts";
import {digest,indexFile,unpackReceipt,type ReportListing,type IndexFile} from "./fund-current-report-index.ts";
import type {DisclosureBundle} from "./fund-current-report-source.ts";
import {disclosureFunds,disclosureId} from "./fund-current-reports.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {newYorkDate,newYorkTimestamp} from "./time.ts";

const now=()=>new Date().toISOString();
const ceiling=300_000;
type Selection=ReportListing & Pick<FilingEvent,"funds">;
const target=(row:Selection)=>filingUrl(row.cik,row.accession);

export function selectedReports(bundle:DisclosureBundle){
  const selected:Selection[]=[];
  for(const day of bundle.checked){
    if(!day.reports)throw Error("No verified 8-K listing");
    for(const row of day.reports){
      const funds=disclosureFunds.filter(fund=>
        bundle.signals.some(s=>s.id===disclosureId(fund))&&
        bundle.cohort.funds.find(f=>f.fund===fund)?.companies.includes(row.cik));
      if(funds.length)selected.push({...row,funds});
    }
  }
  if(!selected.length||selected.length>150||new Set(selected.map(target)).size!==selected.length)
    throw Error("Missing, repeated or oversized SEC selection");
  const key=(r:Selection)=>r.day+target(r);
  return selected.sort((a,b)=>key(a)<key(b)?-1:1);
}

// SEC accession pages identify the item numbers and period. Do not download
// exhibits or classify the announcement from its headline.
export function parseFilingPage(page:IndexFile,row:Selection,at:string):FilingEvent{
  const bytes=unpackReceipt(page,target(row),at,ceiling);
  const html=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  const name=row.company.trim().replace(/\s+/g," ");
  function value(key:string){
    const pattern=new RegExp('<div class="infoHead">'+key+'<\\/div>\\s*<div class="info">([\\s\\S]*?)<\\/div>',"g");
    const found=[...html.matchAll(pattern)];
    if(found.length!==1)throw Error("Missing or duplicate EDGAR "+key);
    return found[0][1].trim();
  }
  const accepted=value("Accepted");
  const acceptedAt=/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(accepted)?
    newYorkTimestamp(accepted.replace(/[-:]/g,"").replace(" ","T")):null;
  const event=value("Period of Report");
  const marker=String(row.cik).padStart(10,"0");
  if(!html.includes("<title>EDGAR Filing Documents for "+row.accession+"</title>")||
    !html.includes("<strong>Form 8-K</strong>")||!html.includes('CIK='+marker+'&amp;action=getcompany">'+marker)||
    value("Filing Date")!==row.day||!acceptedAt||acceptedAt>page.modifiedAt||
    newYorkDate(acceptedAt)>row.day||!name||publicDate(event)!==event||event>row.day)
    throw Error("Wrong EDGAR accession, filing, issuer or acceptance clock for "+row.accession);
  const items=value("Items").split(/<br\s*\/?>/i).map(x=>x.trim()).filter(Boolean).map(text=>{
    const code=/^Item (\d\.\d\d):\s+\S/.exec(text)?.[1];
    if(!code||!Object.hasOwn(itemNames,code))throw Error("Review an unrecognized SEC item");
    return code;
  });
  if(!items.length||new Set(items).size!==items.length)throw Error("Missing or repeated 8-K item");
  return {cik:row.cik,accession:row.accession,name,funds:[...row.funds],filed:row.day,event,acceptedAt,items};
}

async function getPage(row:Selection,fetcher:Fetcher,end:AbortSignal){
  const url=target(row);
  let last="",length="";
  const {bytes,retrievedAt}=await publicBytes(url,async (input,init)=>{
    const response=await fetcher(input,{...init,signal:AbortSignal.any([AbortSignal.timeout(10_000),end])});
    if(response.url!==url||response.status!==200||response.redirected||response.headers.has("content-range")||
       response.headers.get("content-type")?.split(";")[0].toLowerCase()!=="text/html"){
      await response.body?.cancel();
      throw Error("Missing EDGAR filing detail");
    }
    last=response.headers.get("last-modified")??"";
    if(!response.headers.has("content-encoding"))length=response.headers.get("content-length")??"";
    return response;
  },ceiling,"text/html");
  if(!last||new Date(last).toUTCString()!==last||!Number.isFinite(Date.parse(last))||(length&&Number(length)!==bytes.length))
    throw Error("Undated or incomplete filing page");
  return indexFile(url,bytes,new Date(last).toISOString(),retrievedAt);
}

// Free requests are serialized and made only in preparation. A late detail
// does not invalidate the original independently checked filing counts.
export async function readFilingEvents(root:string,bundle:DisclosureBundle,cutoff:string,fetcher?:Fetcher){
  if(!rangeInstant(cutoff)||cutoff>now())throw Error("Invalid filing cutoff");
  const selected=selectedReports(bundle),rows:FilingEvent[]=[];
  const base=join(root,".consensus/private-issuer-updates/v1/filing-items-v1");
  const proofs:string[]=[],times=[bundle.verifiedAt];
  const end=AbortSignal.timeout(48_000);
  if(fetcher)await durableDirectory(base,0o700);
  for(const row of selected){
    const file=join(base,digest(target(row))+".json");
    const saved=await readResearchReceipt<IndexFile>(file);
    if(!saved&&!fetcher)throw Error("Missing SEC filing detail");
    if(!saved)await delay(400,undefined,{signal:end});
    const page=saved??await getPage(row,fetcher!,end);
    if(!isDeepStrictEqual(Object.keys(page).sort(),["modifiedAt","original","receivedAt","sha256","url"]))
      throw Error("Invalid SEC page record");
    rows.push(parseFilingPage(page,row,fetcher?now():cutoff));
    if(!saved)await durableJSON(file,page,true);
    proofs.push(digest(JSON.stringify([target(row),page.sha256,page.modifiedAt,page.receivedAt])));
    times.push(page.receivedAt);
  }
  const panel:FilingDetails={method:"edgar-items-v1",comparison:bundle.proof,
    proof:digest(JSON.stringify([bundle.proof,proofs])),verifiedAt:times.sort().at(-1)!,reports:rows};
  checkFilingData(panel,bundle.signals,fetcher?now():cutoff,bundle.checked.map(r=>r.day));
  return panel;
}
