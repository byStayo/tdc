/** Read-only change detection. An intact old workbook alone cannot prove it is still the issuer's current calendar. */
import {createHash} from "node:crypto";
import {issuerSchedules} from "./distribution-schedule.ts";
import {readWithOneReconnect,sourceChunk,sourceResponse} from "./source-failure.ts";

const checked={
  iShares:"4af4758d8cd2cd933e4effd54e98ec7c788e195aa27180e410d47095e13f879e",
  "State Street":"7453b14ef3801fd55bbca7f8569df2d40149b4a107f580625b5aa56130799aef",
  Invesco:"b29be9a67040a5e2a9a5aa39bebf0216698d721bafd4e30db0d199279c26794c",
} as const;
const index={
  "State Street":"https://www.ssga.com/us/en/intermediary/resources/documents/etf-dividend-distributions",
  Invesco:"https://www.invesco.com/us/en/accounts/tax-center/etf-tax-center.html",
} as const;
type Issuer=keyof typeof checked;
type Published=keyof typeof index;
const types={html:"text/html",pdf:"application/pdf",
  xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"};
const now=()=>new Date().toISOString();
type Job={fetcher:typeof fetch;signal:AbortSignal};

async function bytes(url:string,type:keyof typeof types,{fetcher,signal}:Job){
  const response=await sourceResponse(fetcher,url,{credentials:"omit",redirect:"error",cache:"no-store",signal});
  const stream=response.body!.getReader();
  const chunks:Uint8Array[]=[];
  let size=0;
  const limit=type==="html"?1_500_000:1_000_000;
  try{
    const date=response.headers.get("date")??"",served=Date.parse(date);
    if(response.url!==url||response.status!==200||response.redirected||
       response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!==types[type]||
       !Number.isFinite(served)||new Date(served).toUTCString()!==date||Math.abs(served-Date.now())>120_000)
      throw Error("Unverified issuer response");
    for(;;){
      const part=await sourceChunk(stream);
      if(part.done)break;
      size+=part.value.byteLength;
      if(size>limit)throw Error("Issuer document above limit");
      chunks.push(part.value);
    }
  }finally{await stream.cancel().catch(()=>{});stream.releaseLock();}
  const data=Buffer.concat(chunks);
  if(!data.length||type==="pdf"&&data.subarray(0,5).toString()!=="%PDF-"||
      type==="xlsx"&&data.readUInt32LE(0)!==0x04034b50)throw Error("Unexpected calendar format");
  return data;
}

export function calendarLinks(issuer:Published,html:string) {
  const found=new Set<string>();
  // Do not fetch discovered links. Only compare their identities to reviewed URLs.
  const clean=html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"");
  const file=/^(?=.*(?:dividend|distribution))(?=.*(?:schedule|calendar)).*\.(?:pdf|xlsx)$/i;
  for(const m of clean.matchAll(/<a\b[^>]*?\shref\s*=\s*(['"])([^"'<>]*)\1/gi)){
    const url=URL.parse(m[2].replaceAll("&amp;","&"),index[issuer]);
    if(url && file.test(url.pathname.split("/").at(-1)??""))found.add(url.href);
  }
  if(!found.size)throw Error("Missing issuer calendar links");
  return found.size===1&&found.has(issuerSchedules[issuer])?"same":"review";
}

async function examine(issuer:Issuer,job:Job) {
  const get=(link:string,type:keyof typeof types)=>readWithOneReconnect(u=>bytes(u,type,job),link,()=>!job.signal.aborted);
  let directory:"fixed"|"same"|"review"|"unavailable"=issuer==="iShares"?"fixed":"unavailable";
  if(issuer!=="iShares"){
    try{
      const html=new TextDecoder("utf-8",{fatal:true}).decode(await get(index[issuer],"html"));
      directory=calendarLinks(issuer,html);
    }catch{ /* Distinguish a failed index from the state of an older file. */ }
  }
  let sha256:string|null=null;
  try{
    const data=await get(issuerSchedules[issuer],issuer==="Invesco"?"xlsx":"pdf");
    sha256=createHash("sha256").update(data).digest("hex");
  }catch{ /* Do not store a failed or partially read document. */ }
  const state=directory==="review"||sha256&&sha256!==checked[issuer]?"review" as const:
    !sha256||directory==="unavailable"?"unavailable" as const:"matched" as const;
  return {issuer,state,directory,sha256,checkedAt:now()};
}

export async function checkIssuerSchedules(fetcher:typeof fetch=fetch) {
  const job={fetcher,signal:AbortSignal.timeout(18_000)};
  const rows=await Promise.all((Object.keys(checked) as Issuer[]).map(issuer=>examine(issuer,job)));
  return {matched:rows.filter(r=>r.state==="matched").length,rows};
}
