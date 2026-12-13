import {createHash} from "node:crypto";
import {join} from "node:path";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

export const dispersionFolder=".consensus/private-research/funding-dispersion-v1";
const dates="startPeriod=2021-12-20&endPeriod=2026-10-30";
export const fundingInputs={
  estr:{
    url:"https://data-api.ecb.europa.eu/service/data/EST/B.EU000A2X2A25.CM+R25+R75+RP?"+dates+"&format=csvdata&detail=dataonly&includeHistory=true",
    sha256:"d882a2a63491a8c8e44690b563bc29426c8e67a1c26b0d55f4e2c8c09e6fa31a",
    bytes:281509,
    attribution:"Source: ECB. Original €STR percentiles and flags. Calculations by The Daily Consensus.",
    terms:"https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html",
  },
  effr:{
    url:"https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json?startDate=2021-12-20&endDate=2026-10-30",
    sha256:"f5f56a03434f8b6c48c8b43facb286576bf3ed959998f0142e56b2098cf3e6a7",
    bytes:344933,
    attribution:"EFFR data from the Federal Reserve Bank of New York. Calculations by The Daily Consensus.",
    terms:"https://www.newyorkfed.org/privacy/termsofuse",
  },
} as const;
type Original={url:string;sha256:string;attribution:string;terms:string;raw:string;retrievedAt:string;bytes:number};

function verify(key:keyof typeof fundingInputs,doc:Original) {
  const spec=fundingInputs[key];
  const time=Date.parse(doc.retrievedAt);
  if(doc.url!==spec.url || doc.terms!==spec.terms || doc.attribution!==spec.attribution ||
     doc.sha256!==spec.sha256 || doc.bytes!==spec.bytes || typeof doc.raw!=="string" ||
     Buffer.byteLength(doc.raw)!==spec.bytes || createHash("sha256").update(doc.raw).digest("hex")!==spec.sha256 ||
     !Number.isFinite(time) || doc.retrievedAt!==new Date(time).toISOString() ||
     time<Date.parse("2026-11-02T20:00:00Z") || time>Date.now())
    throw Error("The original "+key+" observation file or attribution changed");
  return doc;
}

async function readOriginal(folder:string,key:keyof typeof fundingInputs,capture:boolean) {
  const path=join(folder,key+".json");
  const old=await readResearchReceipt<Original>(path);
  if(old) return verify(key,old);
  if(!capture) throw Error("Missing private "+key+" source. Capture the inputs before comparison");
  const spec=fundingInputs[key];
  const result=await fetch(spec.url,{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(55000)});
  if(result.status!==200 || !result.body) throw Error(key+" delivery failed with "+result.status);
  const chunks:Uint8Array[]=[];
  let size=0;
  const reader=result.body.getReader();
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.byteLength;
      if(size>spec.bytes) {
        await reader.cancel();
        throw Error(key+" response exceeds the reviewed data size");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const raw=Buffer.concat(chunks).toString("utf8");
  if(size!==spec.bytes || createHash("sha256").update(raw).digest("hex")!==spec.sha256)
    throw Error(key+" received a different vintage ("+size+" bytes, "+createHash("sha256").update(raw).digest("hex")+")");
  const doc=verify(key,{...spec,raw,retrievedAt:new Date().toISOString()});
  await durableDirectory(folder,0o700);
  await durableJSON(path,doc,true);
  return doc;
}

// Input preparation is intentionally independent of all price and label work.
export async function readFundingSources(root:string,capture=false) {
  const folder=join(root,dispersionFolder);
  const estr=await readOriginal(folder,"estr",capture);
  const effr=await readOriginal(folder,"effr",capture);
  return {estr,effr};
}
