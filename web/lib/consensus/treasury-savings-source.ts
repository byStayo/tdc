import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {savingsAPI,savingsId,savingsSignal,savingsWindow,statementPDF} from "./treasury-savings-point.ts";
import {newYorkDate} from "./time.ts";
import type {Signal} from "./types.ts";

type Window=NonNullable<ReturnType<typeof savingsWindow>>;
type Delivery={url:string;retrievedAt:string;modifiedAt:string|null;sha256:string;body:string};
type Index={version:1;target:string;documents:string[];api:Delivery};
const location=(root:string)=>join(root,".consensus/private-treasury-savings/v1");
const sha=(body:Buffer|string)=>createHash("sha256").update(body).digest("hex");
const apiURL=(w:Window)=>savingsAPI(w.dates[0],w.dates[5]);
const now=()=>new Date().toISOString();
const check=(ok:unknown)=>{if(!ok)throw Error("Daily Treasury Statement evidence is incomplete or inconsistent");};

export function readSavingsTable(text:string,w:Window){
  const {data,meta}=JSON.parse(text);
  check(Array.isArray(data)&&data.length===6&&meta.count===6&&meta["total-count"]===6&&meta["total-pages"]===1);
  return w.dates.map((date,i)=>{
    const r=data[i];
    check(r.record_date===date && r.transaction_type==="Issues" && r.security_market==="Nonmarketable" &&
      r.security_type==="United States Savings Securities" && r.security_type_desc==="Cash Issue Price" &&
      r.table_nbr==="IIIA" && r.table_nm==="Public Debt Transactions");
    const amounts=[r.transaction_today_amt,r.transaction_mtd_amt,r.transaction_fytd_amt];
    check(amounts.every(x=>typeof x==="string" && /^(0|[1-9]\d{0,8})$/.test(x)));
    return {date,amounts:amounts.map(Number)};
  });
}

export function readSavingsPDF(text:string,date:string){
  const stamp=new Intl.DateTimeFormat("en-US",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"})
    .format(new Date(date));
  const lines=text.split(/\r?\n/).map(s=>s.trim().replace(/\s+/g," "));
  check(lines[0]==="DAILY TREASURY STATEMENT" && lines[2]===stamp && lines[3].includes("rounded in millions"));
  const idx=lines.indexOf("TABLE IIIA - Public Debt Transactions");
  check(idx>0&&lines.lastIndexOf(lines[idx])===idx);
  const table=lines.slice(idx,idx+30);
  check(table.some(s=>/^Issues Today .+ Redemptions Today /.test(s)));
  const rows=table.filter(s=>s.startsWith("Cash Issue Price "));
  const at=table.indexOf(rows[0]);
  check(rows.length===1 && at>0 && table[at-1].startsWith("United States Savings Securities:") &&
    table[at+1]?.startsWith("Interest Increment "));
  const values=rows[0].split(" ").slice(3,6);
  check(values.length===3 && values.every(v=>/^(?:0|[1-9]\d{0,2}(?:,\d{3})*)$/.test(v)));
  return values.map(v=>Number(v.replaceAll(",","")));
}

// The PDF is immutable and the hash is recomputed before each lookup. Cache
// only the bounded text extraction, never a source path or an admission.
const extracted=new Map<string,string>();
async function pdfText(bytes:Buffer){
  const key=sha(bytes),saved=extracted.get(key);
  if(saved)return saved;
  const result=await new Promise<string>((resolve,reject)=>{
    const child=execFile("pdftotext",["-f","1","-l","2","-layout","-","-"],
      {timeout:60_000,encoding:"utf8",maxBuffer:100_000},(error,out,err)=>{
        if(error || err.trim())return reject(Error("The Treasury statement could not be read"));
        resolve(out);
      });
    child.stdin!.on("error",reject);child.stdin!.end(bytes);
  });
  if(extracted.size>=12)extracted.delete(extracted.keys().next().value!);
  extracted.set(key,result);
  return result;
}
function unpack(doc:Delivery,url:string,cutoff:string,pdf:boolean){
  check(doc.url===url && rangeInstant(doc.retrievedAt) && doc.retrievedAt<=cutoff && doc.retrievedAt<=now() &&
    typeof doc.body==="string" && doc.body.length>0 && doc.body.length<500_000);
  const body=Buffer.from(doc.body,"base64");
  check(body.toString("base64")===doc.body && sha(body)===doc.sha256);
  if(pdf)check(body.length<=300_000 && body.subarray(0,5).toString()==="%PDF-" && rangeInstant(doc.modifiedAt) &&
    doc.modifiedAt<=doc.retrievedAt);
  else check(body.length<=50_000 && doc.modifiedAt===null);
  return body;
}
async function capture(url:string,pdf:boolean,fetcher:Fetcher):Promise<Delivery>{
  let modifiedAt:string|null=null;
  const mime=pdf?"application/pdf":"application/json";
  const result=await publicBytes(url,async(req,init)=>{
    const r=await fetcher(req,init);
    if(r.ok){
      check(r.status===200 && !r.redirected && (!r.url || r.url===req) &&
        r.headers.get("content-type")?.split(";")[0]===mime);
      if(pdf){
        const header=r.headers.get("last-modified");
        if(!header || new Date(header).toUTCString()!==header)throw Error("Missing Treasury revision date");
        modifiedAt=new Date(header).toISOString();
      }
    }
    return r;
  },pdf?300_000:50_000,mime);
  return {url,modifiedAt,retrievedAt:result.retrievedAt,sha256:result.sha256,body:result.bytes.toString("base64")};
}

async function verify(w:Window,index:Index,pdfs:Delivery[],cutoff:string){
  check(index.version===1 && index.target===w.target.session && index.documents.length===6 && pdfs.length===6);
  const rows=readSavingsTable(unpack(index.api,apiURL(w),cutoff,false).toString("utf8"),w);
  check(index.api.retrievedAt>=w.prior.closeAt);
  for(const [i,doc] of pdfs.entries()){
    const {date,amounts}=rows[i],bytes=unpack(doc,statementPDF(date),cutoff,true);
    check(index.documents[i]===sha(JSON.stringify(doc)) &&
      newYorkDate(doc.modifiedAt!)===(w.dates[i+1]??w.prior.session) &&
      doc.modifiedAt!<=index.api.retrievedAt && isDeepStrictEqual(readSavingsPDF(await pdfText(bytes),date),amounts));
  }
  const received=[index.api,...pdfs].map(d=>d.retrievedAt).sort().at(-1)!;
  return savingsSignal(rows.map(r=>({date:r.date,value:r.amounts[0]})),pdfs[5].modifiedAt!,received,sha(JSON.stringify(index)));
}
const reportFile=(dir:string,date:string)=>join(dir,"statement-"+date+".json");
const indexFile=(dir:string,w:Window)=>join(dir,"opening-"+w.target.session+".json");
export async function loadSavings(root:string,cutoff:string){
  const w=savingsWindow(cutoff);
  if(!w)return null;
  const dir=location(root),index=await readResearchReceipt<Index>(indexFile(dir,w));
  if(!index)return null;
  const pdfs:Delivery[]=[];
  for(const date of w.dates){
    const doc=await readResearchReceipt<Delivery>(reportFile(dir,date));
    if(!doc)throw Error("Missing Treasury statement");
    pdfs.push(doc);
  }
  return verify(w,index,pdfs,cutoff);
}
export async function collectSavings(root:string,fetcher:Fetcher=fetch){
  const at=now(),w=savingsWindow(at);
  if(!w)return {status:"outside-window",requests:0};
  const summary=(row:Signal,requests:number)=>({status:"checked",observed:row.source.observedAt,
    revision:row.source.vintageAt,target:w.target.session,matched:row.series.length,requests});
  const previous=await loadSavings(root,at);
  if(previous)return summary(previous,0);
  const dir=location(root);
  const api=await capture(apiURL(w),false,fetcher);
  readSavingsTable(unpack(api,apiURL(w),now(),false).toString("utf8"),w);
  const pdfs:Delivery[]=[],fresh=new Set<string>();
  for(const date of w.dates){
    const doc=await readResearchReceipt<Delivery>(reportFile(dir,date));
    if(!doc)fresh.add(date);
    pdfs.push(doc??await capture(statementPDF(date),true,fetcher));
  }
  const index:Index={version:1,target:w.target.session,documents:pdfs.map(d=>sha(JSON.stringify(d))),api};
  const row=await verify(w,index,pdfs,now());
  if(now()>=w.target.openAt)throw Error("Opening passed before Treasury collection finished");
  await durableDirectory(dir,0o700);
  for(const [i,date] of w.dates.entries())if(fresh.has(date))await durableJSON(reportFile(dir,date),pdfs[i],true);
  await durableJSON(indexFile(dir,w),index,true);
  check(isDeepStrictEqual(await loadSavings(root,now()),row));
  return summary(row,1+fresh.size);
}
export async function verifySavingsOriginals(root:string,signals:Signal[],cutoff:string){
  const rows=signals.filter(s=>s.id===savingsId);
  if(rows.length && (rows.length!==1 || !isDeepStrictEqual(rows[0],await loadSavings(root,cutoff))))
    throw Error("Savings comparison disagrees with the six original Treasury statements");
}
