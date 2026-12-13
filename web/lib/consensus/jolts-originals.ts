import {createHash} from "node:crypto";
import {join} from "node:path";
import {gunzipSync,gzipSync} from "node:zlib";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

export const joltsIndex="https://www.bls.gov/bls/news-release/jolts.htm";
export type JoltsLink={url:string;period:string;day:string};
type Original={url:string;retrievedAt:string;sha256:string;gzip:string};
const names="January February March April May June July August September October November December".split(" ");
const day=(s:string)=>new Date(s).toISOString().slice(0,10);
const hash=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
const bytesLimit=2_000_000;
const pattern=/^https:\/\/www\.bls\.gov\/news\.release\/(?:archives\/jolts_\d{8}\.htm|history\/jolts_\d{8}\.txt)$/;

export function joltsLinks(html:string){
  const links:JoltsLink[]=[];
  const list=html.replace(/<li>\s*<a href="(\/news\.release\/archives\/jolts_\d{8}\.htm)">([a-z]+ 20\d\d)<\/a>/gi,
    '<li>$2 (<a href="$1">HTML</a>)');
  for(const line of list.matchAll(/<li>\s*([A-Za-z]+)\s+(20\d\d)\s*\(\s*<a href="(\/news\.release\/(?:archives|history)\/jolts_(\d\d)(\d\d)(20\d\d)\.(?:txt|htm))">(?:HTML|TXT)<\/a>/gi)){
    const m=names.indexOf(line[1])+1, period=line[2]+"-"+String(m).padStart(2,"0");
    const published=line[6]+"-"+line[4]+"-"+line[5];
    const url="https://www.bls.gov"+line[3];
    // The February 12, 2013 link is labelled December 2013 in the archive.
    // Preserve the contradiction for exclusion. Never synthesize a month.
    const earlier=period<published.slice(0,7);
    if(!m || !pattern.test(url) || day(published)!==published ||
       (!earlier && !(period==="2013-12" && published==="2013-02-12")))
      throw Error("Inconsistent BLS reference month or publication date");
    links.push({day:published,url,period});
  }
  links.sort((a,b)=>a.day.localeCompare(b.day));
  if(!links.length || new Set(links.map(l=>l.day)).size!==links.length)
    throw Error("Missing or ambiguous JOLTS index");
  return links;
}

export function decodeJolts(original:Original,url:string,asOf:string){
  if(!original || (url!==joltsIndex && !pattern.test(url)) || original.url!==url ||
    new Date(asOf).toISOString()!==asOf || new Date(original.retrievedAt).toISOString()!==original.retrievedAt ||
    original.retrievedAt>asOf || typeof original.gzip!=="string" || original.gzip.length>3_000_000)
    throw Error("Invalid JOLTS delivery");
  const raw=Buffer.from(original.gzip,"base64");
  if(raw.toString("base64")!==original.gzip)throw Error("Invalid JOLTS encoding");
  const bytes=gunzipSync(raw,{maxOutputLength:bytesLimit});
  if(!bytes.length||hash(bytes)!==original.sha256)throw Error("JOLTS original changed");
  return {body:bytes.toString("utf8"),sha256:original.sha256,retrievedAt:original.retrievedAt};
}

export async function fetchJolts(url:string,fetcher:Fetcher=fetch):Promise<Original>{
  if(url!==joltsIndex && !pattern.test(url))throw Error("Unexpected JOLTS source");
  const {bytes,sha256,retrievedAt}=await publicBytes(url,async (u,init)=>{
    const response=await fetcher(u,init);
    if(response.status!==200 || response.redirected || (response.url && response.url!==url) ||
       !/^text\/(plain|html)\b/i.test(response.headers.get("content-type")??""))
      throw Error("Unexpected BLS response");
    return response;
  },bytesLimit,"text/html,text/plain");
  return {url,sha256,retrievedAt,gzip:gzipSync(bytes).toString("base64")};
}

export async function storedJolts(folder:string,key:string,url:string,collect=false){
  if(!/^(?:index|\d{4}-\d\d-\d\d|[a-f0-9]{64})$/.test(key))throw Error("Invalid JOLTS file key");
  const path=join(folder,key+".json");
  let original=await readResearchReceipt<Original>(path);
  if(!original && collect){
    await durableDirectory(folder,0o700);
    original=await fetchJolts(url);
    const value=decodeJolts(original,url,new Date().toISOString());
    if(!/Job\s+Openings\s+and\s+Labor\s+Turnover/i.test(value.body))throw Error("Different BLS release");
    await durableJSON(path,original,true);
  }
  if(!original)throw Error("Missing JOLTS delivery");
  return decodeJolts(original,url,new Date().toISOString());
}
