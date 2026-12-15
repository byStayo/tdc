import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { gzipSync, gunzipSync } from "node:zlib";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { ETF_CONTRACTS, fundOptionsSignal } from "./fund-options.ts";
import { optionDocument, optionCover, optionFilers,
  type OptionDisclosures, type OptionFiler } from "./fund-option-identity.ts";
import { secInstant, filingAvailable } from "./manager-funds.ts";
import { publicBytes, type Fetcher } from "./public-source.ts";
import { readDocument } from "./read-document.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

const folder=(root:string)=>join(root,".consensus/private-sec-fund-options/v1");
const hex=(s:Buffer|string)=>createHash("sha256").update(s).digest("hex");
const signature=(r:unknown)=>hex(JSON.stringify(r));
const now=()=>new Date().toISOString();
const list=["EPI","THRV"] as const;
type Original={url:string; sha256:string; retrievedAt:string; gzip:string};
type Check={method:"nport-etf-options-v1"; checkedAt:string; catalogs:string[]; sha256:string};
type Listing={accession:string; document:string; index:string};
type Packet={series:string;submissions:string;originals:Listing[]};
const checkFile=(root:string,at:string)=>join(folder(root),"checks",newYorkDate(at)+".json");
const catalogs=(fund:OptionFiler)=>[
  "https://data.sec.gov/submissions/CIK"+optionFilers[fund].cik+".json",
  "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK="+optionFilers[fund].series+
    "&type=NPORT-P&owner=exclude&count=40",
];

// Discover only accessions shown for this exact series. The Python reader
// independently checks the listing, submissions, index dates and XML identities.
export function optionAccessions(name:OptionFiler,series:Buffer,submissions:Buffer,at:string) {
  const filer=optionFilers[name];
  const data=JSON.parse(submissions.toString("utf8"));
  const rows=data?.filings?.recent;
  if(!secInstant(at)||String(data.cik).padStart(10,"0")!==filer.cik || data.name!==filer.name ||
    !rows || !["form","filingDate","reportDate","acceptanceDateTime","accessionNumber"].every(key=>
      Array.isArray(rows[key]) && rows[key].length===rows.form.length && rows.form.length>0 && rows.form.length<=2000))
    throw Error("Invalid Form N-PORT submissions");
  const matches=[...series.toString("utf8").matchAll(/href=["']\/Archives\/edgar\/data\/(\d+)\/(\d{18})\/(\d{10}-\d{2}-\d{6})-index\.html?["']/gi)];
  if(matches.length<2 || matches.length>40 || new Set(matches.map(m=>m[3])).size!==matches.length)
    throw Error("Incomplete Form N-PORT series listing");
  const releases=matches.map(([,cik,folder,accession])=>{
    if(Number(cik)!==Number(filer.cik) || folder!==accession.replaceAll("-","")) throw Error("Unexpected N-PORT link");
    const i=rows.accessionNumber.indexOf(accession);
    if(i===-1)return null; // Older pages can predate the rolling inventory. Python bounds each one by filing date.
    const period=rows.reportDate[i],filed=rows.filingDate[i],accepted=rows.acceptanceDateTime[i];
    if(rows.accessionNumber.lastIndexOf(accession)!==i || !/^\d{4}-(03-31|06-30|09-30|12-31)$/.test(period) ||
      period>=filed || filingAvailable({filed,accepted})>at) throw Error("Inconsistent filing dates");
    return {period,accession,form:rows.form[i]};
  }).filter(r=>r!==null).sort((a,b)=>b.period.localeCompare(a.period));
  if(releases.length<2 || releases[0].period===releases[1].period || releases[1].period===releases[2]?.period ||
    releases.slice(0,2).some(r=>r.form!=="NPORT-P"))throw Error("Insufficient or amended ETF option history");
  return releases.slice(0,2);
}

async function reconstruct(root:string,at:string,saved:Check|null,fetcher?:Fetcher) {
  const dir=folder(root),date=newYorkDate(at);
  const proofs:string[][]=[],stamps:string[]=[],keys:string[]=[];
  const records:Partial<Record<OptionFiler,Packet>>={};
  const deliveries:{dir:string; path:string; doc:Original}[]=[];
  let next=0;
  const read=async(url:string,max:number,mutable=false)=>{
    const key=mutable ? saved?.catalogs[keys.length]:hex(url);
    const dest=join(dir,mutable?"catalogs":"originals");
    const file=(k:string)=>join(dest,k+".json");
    if(key!==undefined && !/^[0-9a-f]{64}$/.test(key)) throw Error("Unknown N-PORT file");
    let doc=key ? await readResearchReceipt<Original>(file(key)):null;
    const collect=!doc;
    if (!doc) {
      if (!fetcher || saved) throw Error("Missing N-PORT original");
      await delay(Math.max(0,next-Date.now()));
      next=Date.now()+500;
      const {bytes,retrievedAt,sha256}=await publicBytes(url,fetcher,max);
      doc={url,sha256,retrievedAt,gzip:gzipSync(bytes).toString("base64")};
    }
    if(doc.url!==url || !secInstant(doc.retrievedAt) || doc.retrievedAt>(saved?at:now()) ||
       (mutable && newYorkDate(doc.retrievedAt)!==date) || doc.gzip.length>3_900_000 ||
       Object.keys(doc).sort().join()!=="gzip,retrievedAt,sha256,url") throw Error("Unexpected N-PORT delivery");
    const bytes=gunzipSync(Buffer.from(doc.gzip,"base64"),{maxOutputLength:max});
    if (!bytes.length || hex(bytes)!==doc.sha256 || (mutable && saved && key!==signature(doc)))
      throw Error("Changed N-PORT document");
    if (mutable) keys.push(signature(doc));
    else { proofs.push([url,doc.sha256,doc.retrievedAt]);stamps.push(doc.retrievedAt); }
    if(collect) deliveries.push({dir:dest,path:file(mutable?signature(doc):hex(url)),doc});
    return {raw:bytes,at:doc.retrievedAt};
  };
  for(const fund of list) {
    const [a,b]=catalogs(fund);
    const sub=await read(a,2_000_000,true),series=await read(b,300_000,true);
    const entries=optionAccessions(fund,series.raw,sub.raw,[sub.at,series.at].sort()[0]);
    const originals:Listing[]=[];
    for(const {accession} of entries) {
      const index=await read(optionCover(fund,accession),300_000);
      const xml=await read(optionDocument(fund,accession)+"primary_doc.xml",1_500_000);
      originals.push({accession,index:index.raw.toString("base64"),document:xml.raw.toString("base64")});
    }
    records[fund]={submissions:sub.raw.toString("base64"),series:series.raw.toString("base64"),originals};
  }
  const out=await readDocument({report:"fundOptions",data:Buffer.from(JSON.stringify(records))});
  const checked:OptionDisclosures=JSON.parse(out);
  if(checked.length!==4 || checked.some((item,i)=>records[item.fund]?.originals[i%2].accession!==item.accession ||
      filingAvailable(item)>stamps[i*2] || filingAvailable(item)>stamps[i*2+1]))
    throw Error("Option document predates release or is out of sequence");
  const method="nport-etf-options-v1";
  const checkedAt=saved?at:now();
  if(newYorkDate(checkedAt)!==date)throw Error("Restart N-PORT review for the new date");
  const sha256=signature([method,proofs,checked]);
  const check:Check={method,checkedAt,catalogs:keys,sha256};
  if(saved && !isDeepStrictEqual(saved,check))throw Error("N-PORT input or calculation changed");
  const signal=fundOptionsSignal(checked,stamps.sort().at(-1)!,sha256,checkedAt);
  // A transport can return HTML or partial XML with a 200. An immutable
  // accession is only reusable after the whole packet reconciles.
  for(const item of deliveries) {
    await durableDirectory(item.dir,0o700);
    await durableJSON(item.path,item.doc,true);
  }
  return {signal,check};
}

export async function loadFundOptions(root:string,cutoff:string) {
  if(!secInstant(cutoff))throw Error("Missing N-PORT cutoff");
  const check=await readResearchReceipt<Check>(checkFile(root,cutoff));
  if(!check)return null;
  if(!secInstant(check.checkedAt) || check.checkedAt>cutoff || newYorkDate(check.checkedAt)!==newYorkDate(cutoff) ||
     !Array.isArray(check.catalogs) || check.catalogs.length!==4 || check.catalogs.some(s=>!(/^[0-9a-f]{64}$/.test(s))))
    throw Error("Fund option checks must precede the same day’s cutoff");
  return (await reconstruct(root,check.checkedAt,check)).signal;
}

export async function collectFundOptions(root:string,fetcher:Fetcher=fetch) {
  const at=now();
  const prior=await loadFundOptions(root,at);
  if(prior)return prior;
  const {signal,check}=await reconstruct(root,at,null,fetcher);
  await durableDirectory(join(folder(root),"checks"),0o700);
  await durableJSON(checkFile(root,at),check,true);
  return signal;
}

export async function verifyFundOptionOriginals(root:string,signals:Signal[],cutoff:string) {
  const row=signals.find(s=>s.id===ETF_CONTRACTS);
  if(row && !isDeepStrictEqual(row,await loadFundOptions(root,cutoff)))
    throw Error("Option holdings do not match the original N-PORT reports");
}
