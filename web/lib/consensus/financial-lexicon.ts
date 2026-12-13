import { createHash } from "node:crypto";
import { join,resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { durableJSON } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

// SentiBigNomics (Consoli, Barbaglia & Manzan). Apache 2.0.
// Store the upstream licence alongside the unmodified, pinned word list.
// Parse literal assignments only. The downloaded Python is never executed.
export const financialLexiconRevision="a2ff8e2ea9936848ef9562b9e4db6dfed9588ad4";
const origin="https://raw.githubusercontent.com/consose/SentiBigNomics/"+financialLexiconRevision+"/";
const base=fileURLToPath(new URL("../../.editorial",import.meta.url));
const dictionary={path:"python/senti_bignomics.py",size:280650,
  sha256:"6011821b6ae8b336064d13187a67bacd097a3a694eb52b3d5e46a546b6efbccd"};
const license={path:"LICENSE",size:11357,sha256:"c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4"};
type Original={revision:string;source:string;license:string};
export type Polarity=ReadonlyMap<string,number>;

function check(t:string,expected:typeof dictionary){
  if(typeof t!=="string" || Buffer.byteLength(t)!==expected.size ||
    createHash("sha256").update(t).digest("hex")!==expected.sha256)
    throw Error("Financial vocabulary needs its pinned word list and licence");
}
function decode(receipt:Original):Polarity{
  if(receipt.revision!==financialLexiconRevision)throw Error("Unknown vocabulary revision");
  check(receipt.source,dictionary);
  check(receipt.license,license);
  const map=new Map<string,number>();
  for(const line of receipt.source.split(/\r?\n/)){
    if(!line.trim()||line.startsWith("#")||line==="senti_bignomics = {}")continue;
    const row=/^senti_bignomics\['([a-z -]+)'\] = \['(-?\d+(?:\.\d+)?)'\]$/.exec(line);
    if(!row || map.has(row[1])||Math.abs(Number(row[2]))>1)throw Error("Unexpected financial vocabulary row");
    map.set(row[1],Math.round(Number(row[2])*1000));
  }
  if(map.size!==7295)throw Error("Missing financial vocabulary entries");
  return map;
}

async function download(file:typeof dictionary,request:typeof fetch){
  const r=await request(origin+file.path,{redirect:"error",signal:AbortSignal.timeout(10_000),
    credentials:"omit",cache:"no-store"});
  if(r.status!==200 || !r.body)throw Error("Financial vocabulary unavailable");
  const reader=r.body.getReader();
  const bytes:Uint8Array[]=[];
  let n=0;
  try {
    for(;;){
      const chunk=await reader.read();
      if(chunk.done)break;
      n+=chunk.value.byteLength;
      if(n>file.size){
        await reader.cancel().catch(()=>undefined);
        throw Error("Oversized financial vocabulary file");
      }
      bytes.push(chunk.value);
    }
  } finally {reader.releaseLock();}
  const t=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(bytes));
  check(t,file);
  return t;
}

// First-run installation happens before reading any author or message. A
// missing optional diagnostic never suppresses an otherwise good delivery.
export async function cachedFinancialLexicon(folder:string):Promise<Polarity|null>{
  const saved=await readResearchReceipt<Original>(join(folder,"financial-vocabulary-"+financialLexiconRevision+".json"));
  return saved ? decode(saved) : null;
}

export async function financialLexicon(folder:string,request?:typeof fetch):Promise<Polarity|null>{
  const file=join(folder,"financial-vocabulary-"+financialLexiconRevision+".json");
  const saved=await cachedFinancialLexicon(folder);
  if(saved)return saved;
  if(!request && resolve(folder)!==base)return null;
  const [terms,source]=await Promise.all([download(license,request??fetch),download(dictionary,request??fetch)]);
  const original={revision:financialLexiconRevision,license:terms,source};
  const result=decode(original);
  await durableJSON(file,original,true);
  return result;
}
