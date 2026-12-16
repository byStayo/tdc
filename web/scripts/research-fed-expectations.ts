import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableJSON} from "../lib/publication-storage.ts";
import {controlHash,prelaunchPrices} from "../lib/consensus/prelaunch-domestic-prices.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {treasuryYieldFile,treasuryYieldPoints} from "../lib/consensus/fed-market-data.ts";
import {alignNominalYields,type NominalCurve} from "../lib/consensus/treasury-rate-risk.ts";
import {fedCases,fedDesign,selectionHash,type FedRelease} from "../lib/consensus/fed-expectations-research.ts";
import {fedSamples,fedMethod,fedStart,predictFed,scoreFed} from "../lib/consensus/fed-expectations-study.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const digest=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
const dir=join(root,".consensus/private-research/econ-futures-v1");
const args=process.argv.slice(2);
if(args.length>1 || args.length===1&&!["--score","--check-inputs"].includes(args[0]))
  throw Error("Use [--score | --check-inputs]. All modes are offline.");

async function inputs(){
  for(const [path,pin] of [
    ["docs/FED_EXPECTATIONS_RESEARCH.md",fedDesign],
    ["lib/consensus/learning.ts","d109a465c5f9c5d7db9e0f9ec1bd4f27451e65f4b77d09f3c774ec89bab6f8b9"],
    ["lib/consensus/model.ts","5a89d62c6a732ba3fecde8839104a1ae375097d38c6a0b34fd9a8c0521666fd6"]
  ]) if(digest(await readFile(join(root,path)))!==pin)throw Error("Fed design or fitting code changed");
  const hashes:string[]=[],levels:NominalCurve[]=[];
  for(let year=2022;year<=2026;year++){
    const v=await readResearchReceipt<{source:string;retrievedAt:string;sha256:string;xml:string}>(
      join(root,".consensus/private-ads","treasury-"+year+".json"));
    if(!v||v.source!==treasuryYieldFile(year)||new Date(v.retrievedAt).toISOString()!==v.retrievedAt||
      v.retrievedAt.slice(0,10)!=="2026-11-19"||digest(v.xml)!==v.sha256)throw Error("Different Treasury input");
    hashes.push(v.sha256);
    const points=treasuryYieldPoints(v.xml,year,year+"-12-31");
    levels.push(...alignNominalYields(points).filter(r=>r[0]<="2026-11-02"));
  }
  const source=digest(JSON.stringify(hashes));
  const originals=await readResearchReceipt<FedRelease[]>(join(dir,"originals.json"));
  if(!originals || source!=="baec668c9a976a8dfb724dcdc04034a6112cf0d4f5fab9aeeb85f277cf403ad0" ||
      controlHash!=="23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c")throw Error("Missing Fed controls");
  const rows=fedCases(originals,levels);
  // Pin the inputs and schedule before the first price control is opened.
  if(digest(JSON.stringify(rows))!=="2e7f9f97f1eaaf1b30a4e60ce7eefb5b2a96624b2fea25c50273e0bf0d68a8ea")
    throw Error("Changed reconstruction");
  return {rows,info:{method:fedMethod,design:fedDesign,selectionHash,source,originals:originals.map(d=>d.sha256),
    controlHash,training:fedStart-1,eligible:rows.length,dates:rows.length-fedStart,
    first:rows[fedStart].target,last:rows.at(-1)!.target}};
}

async function run(){
  const {rows,info}=await inputs();
  if(args[0]==="--check-inputs")return info;
  const file=join(dir,"score.json");
  const original=await readResearchReceipt(file);
  if((args[0]==="--score")===(original!==null))
    throw Error(original?"Fed result already exists. Replay without --score.":"No previous Fed score");
  const prices=await prelaunchPrices(root);
  const groups=prices.map(({fund,prices,hash})=>({fund,hash,predictions:predictFed(fedSamples(fund,prices,rows))}));
  const results=[...groups.map(g=>scoreFed([g])),scoreFed(groups)];
  const study={...info,days:rows.slice(fedStart).map(r=>r.target),groups,results};
  if(!original)await durableJSON(file,study,true);
  if(!isDeepStrictEqual(study,original??await readResearchReceipt(file)))throw Error("Fed comparison does not reproduce");
  return {...info,results,digest:digest(JSON.stringify(study))};
}
const release=await acquirePublicationLock(root,"private-fed-research");
let failure:{error:unknown}|undefined;
try{console.log(JSON.stringify(await run()));}
catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
