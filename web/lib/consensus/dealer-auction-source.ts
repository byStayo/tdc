import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {publicDate} from "../public-normalization.ts";
import {DEALER_OUTLOOK,DEALER_SURVEYS,auctionGroups,dealerOutlookSignal,type DealerOutlook} from "./dealer-auction-outlook.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";
import type {Signal} from "./types.ts";

const origin="https://home.treasury.gov";
const rootPath=(root:string)=>join(root,".consensus/private-dealer-outlook/v1");
const sha=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const now=()=>new Date().toISOString();
export type DealerFile={url:string;retrievedAt:string;sha256:string;raw:string};
function original(file:DealerFile,url:string,cutoff:string){
  if(!rangeInstant(cutoff)||!file||file.url!==url||!rangeInstant(file.retrievedAt)||file.retrievedAt>cutoff||
     typeof file.raw!=="string"||!file.raw.length||file.raw.length>670000)throw Error("Invalid Treasury survey source");
  const bytes=Buffer.from(file.raw,"base64");
  if(file.sha256!==sha(bytes)||file.raw!==bytes.toString("base64"))throw Error("Survey bytes do not match their digest");
  return bytes;
}
export function dealerSurveyPair(html:string){
  if(!html.includes("Primary Dealer Auction Size Survey"))throw Error("Wrong Treasury survey archive");
  const links=[...html.matchAll(/<a\b[^>]*\bhref=["']?(?:https:\/\/home\.treasury\.gov)?(\/system\/files\/\d+\/auction_survey_(\d{4})(\d{2})(\d{2})\.pdf)["']?[^>]*>\s*([^<]+?)\s*<\/a>/gi)];
  if(links.length<2)throw Error("No pair of Treasury surveys");
  const entries=links.map(m=>({url:origin+m[1],identifier:m[2]+"-"+m[3]+"-"+m[4],quarter:m[5]}));
  const selected=entries.slice(0,2);
  if(entries.some((e,i)=>i>0 && e.identifier>=entries[i-1].identifier))throw Error("Missing order or duplicate Treasury survey");
  return selected.map(({url,identifier,quarter})=>{
    const m=identifier.slice(5,7);
    if(publicDate(identifier)!==identifier || !["04","10"].includes(m) || quarter!==(m==="04"?"2nd Quarter":"4th Quarter"))
      throw Error("Unexpected survey period");
    return {url,date:identifier.slice(0,7)+(m==="04"?"-30":"-31")};
  });
}

function pdfText(bytes:Buffer){
  if(bytes.subarray(0,5).toString()!=="%PDF-"||!bytes.subarray(-64).toString().trimEnd().endsWith("%%EOF"))
    throw Error("Incomplete dealer survey PDF");
  return new Promise<string>((resolve,reject)=>{
    const proc=execFile("pdftotext",["-layout","-","-"],{timeout:60_000,maxBuffer:65_536,encoding:"utf8"},(err,stdout,stderr)=>{
      if(err||stderr.trim()||stdout.split("\f").length!==2||!stdout.endsWith("\f"))
        return reject(Error("Expected an intact single-page survey and pdftotext"));
      resolve(stdout);
    });
    proc.stdin!.on("error",reject);
    proc.stdin!.end(bytes);
  });
}
export function parseDealerTable(text:string,date:string):DealerOutlook[]{
  const rows=text.trim().split(/\r?\n/).map(l=>l.trim().replace(/\s+/g," ")).filter(Boolean);
  const october=date.endsWith("-10-31");
  const first=+date.slice(0,4)+(october?1:0);
  const years=[first,first+1,first+2];
  const fy=years.map(y=>"FY"+String(y).slice(-2));
  const n=rows.findIndex(s=>s.startsWith("Tenor for FY"));
  const respondents=/surveyed all (\d{2}) primary dealers/.exec(rows.join(" "))?.[1];
  const body=rows.join(" ");
  if(!/^\d{4}-(04-30|10-31)$/.test(date) ||
     rows[0]!=="Aggregated Perspectives on Treasury Auction Sizes, "+(october?"October ":"April ")+date.slice(0,4) ||
     !respondents || !body.includes("values of all "+respondents+" responses") ||
     !body.includes("trimmed mean") || !body.includes("amount net of SOMA add-ons") ||
     !body.includes("Auction sizes ($bn) in all tenors by the end of "+fy[0]+", "+fy[1]+", and "+fy[2]) ||
     n<1 || rows.filter(l=>l.startsWith("Tenor for FY")).length!==1 ||
     rows[n-1]!==("Size Expectations Range that would not surprise you ".repeat(3)).trim() ||
     rows[n]!=="Tenor "+fy.map(y=>"for "+y+" Year-End Low High").join(" ") ||
     rows[n+1]!=="MEAN STD ".repeat(9).trim() || rows[n+2]!=="Coupons" || rows.indexOf("TIPS")<=n+2)
    throw Error("Unrecognized dealer population, units or fiscal-year headers");
  const coupons=rows.slice(n+3,rows.indexOf("TIPS"));
  const table=auctionGroups.map(label=>{
    const matches=coupons.filter(l=>l.startsWith(label+" "));
    if(matches.length!==1)throw Error("Missing or repeated long nominal issue group");
    const cells=matches[0].slice(label.length+1).split(" ");
    if(cells.length!==18 || !cells.every(v=>/^\d{1,3}\.\d$/.test(v)))throw Error("Ambiguous dealer column");
    const values=cells.map(Number);
    // One trimmed estimate and two separate range endpoints, each with its own dispersion.
    for(const offset of [0,6,12]){
      const [mean,sd,low,lowSd,high,highSd]=values.slice(offset,offset+6);
      if(low<0 || low>mean || high<mean || high>100 || sd>100 || lowSd>100 || highSd>100)
        throw Error("Dealer estimates and ranges do not agree");
    }
    return values;
  });
  return years.map((target,i)=>({date,respondents:Number(respondents),target,means:table.map(r=>r[6*i])}));
}
function indexPath(root:string,cutoff:string){
  if(!rangeInstant(cutoff))throw Error("Invalid survey date");
  return join(rootPath(root),"index-"+newYorkDate(cutoff)+".json");
}
const pdfPath=(root:string,url:string)=>join(rootPath(root),sha(url)+".json");
function pair(index:DealerFile,at:string){
  const html=original(index,DEALER_SURVEYS,at).toString("utf8");
  if(newYorkDate(index.retrievedAt)!==newYorkDate(at))throw Error("Require today's Treasury survey index");
  return dealerSurveyPair(html);
}
export async function dealerEvidence(files:DealerFile[],cutoff:string){
  if(files.length!==3)throw Error("Require one dealer index and two surveys");
  const [index,...pdfs]=files,entries=pair(index,cutoff);
  const vintages:DealerOutlook[][]=[];
  for(const [i,entry] of entries.entries()){
    const bytes=original(pdfs[i],entry.url,cutoff);
    if(pdfs[i].retrievedAt.slice(0,10)<=entry.date)throw Error("Survey predates its reporting window");
    vintages.push(parseDealerTable(await pdfText(bytes),entry.date));
  }
  const current=vintages[0][0],prior=vintages[1].find(r=>r.target===current.target);
  if(!prior)throw Error("No matching fiscal year");
  const retrievedAt=files.map(f=>f.retrievedAt).sort().at(-1)!;
  return dealerOutlookSignal(prior,current,{retrievedAt,sha256:sha(JSON.stringify(files))},cutoff,pdfs[0].retrievedAt);
}
export async function loadDealerOutlook(root:string,cutoff:string){
  const index=await readResearchReceipt<DealerFile>(indexPath(root,cutoff));
  if(!index)return null;
  const files=[index];
  for(const {url} of pair(index,cutoff)){
    const saved=await readResearchReceipt<DealerFile>(pdfPath(root,url));
    if(!saved)throw Error("Missing Treasury dealer survey");
    files.push(saved);
  }
  return dealerEvidence(files,cutoff);
}
export async function retainDealerOutlook(root:string,files:DealerFile[],cutoff:string){
  const row=await dealerEvidence(files,cutoff);
  const folder=rootPath(root);
  await durableDirectory(folder,0o700);
  for(const file of [...files].reverse()){
    const path=file.url===DEALER_SURVEYS?indexPath(root,cutoff):pdfPath(root,file.url);
    const prior=await readResearchReceipt<DealerFile>(path);
    if(prior){
      if(!isDeepStrictEqual(prior,file))throw Error("A dealer survey with this address already exists");
    }else await durableJSON(path,file,true);
  }
  return row;
}
export async function collectDealerOutlook(root:string,fetcher:Fetcher=fetch,clock=now){
  let requests=0;
  const fetchFile=async(url:string)=>{
    const {bytes,retrievedAt,sha256}=await publicBytes(url,fetcher,500000,url===DEALER_SURVEYS?"text/html":"application/pdf");
    requests++;
    return {url,retrievedAt,sha256,raw:bytes.toString("base64")};
  };
  const index=await readResearchReceipt<DealerFile>(indexPath(root,clock()))??await fetchFile(DEALER_SURVEYS);
  const files=[index];
  for(const {url} of pair(index,clock()))
    files.push(await readResearchReceipt<DealerFile>(pdfPath(root,url))??await fetchFile(url));
  const checked=await retainDealerOutlook(root,files,clock());
  return {status:"checked",requests,through:checked.source.observedAt,summary:checked.summary};
}
export async function verifyDealerOriginals(root:string,signals:Signal[],cutoff:string){
  const rows=signals.filter(s=>s.id===DEALER_OUTLOOK);
  if(!rows.length)return;
  if(rows.length!==1 || !isDeepStrictEqual(rows[0],await loadDealerOutlook(root,cutoff)))
    throw Error("Dealer outlook differs from Treasury originals");
}
