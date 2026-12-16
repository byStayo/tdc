import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {controlHash,prelaunchPrices} from "../lib/consensus/prelaunch-domestic-prices.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {treasuryYieldFile,treasuryYieldPoints} from "../lib/consensus/fed-market-data.ts";
import {alignNominalYields,type NominalCurve} from "../lib/consensus/treasury-rate-risk.ts";
import {events,priorCurves,riskDesign,riskForecasts,scoreRisk,studyCases} from "../lib/consensus/treasury-risk-study.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const digest=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
const file=join(root,".consensus/private-research/treasury-risk-v1/score.json");
const args=process.argv.slice(2);
if(args.length>1 || args.length===1&&!["--score","--check-inputs"].includes(args[0]))
  throw Error("Use [--score | --check-inputs]. All modes are offline.");

async function controls(){
  for(const [path,pin] of [
    ["docs/TREASURY_RATE_RISK.md",riskDesign],
    ["lib/consensus/learning.ts","d109a465c5f9c5d7db9e0f9ec1bd4f27451e65f4b77d09f3c774ec89bab6f8b9"],
    ["lib/consensus/model.ts","5a89d62c6a732ba3fecde8839104a1ae375097d38c6a0b34fd9a8c0521666fd6"]
  ]) if(digest(await readFile(join(root,path)))!==pin)throw Error("Rate risk design or fit changed");
  const hashes:string[]=[],levels:NominalCurve[]=[];
  for(let year=2022;year<=2026;year++){
    const d=await readResearchReceipt<{source:string;retrievedAt:string;sha256:string;xml:string}>(
      join(root,".consensus/private-ads","treasury-"+year+".json"));
    if(!d||d.source!==treasuryYieldFile(year)||new Date(d.retrievedAt).toISOString()!==d.retrievedAt||
        d.retrievedAt.slice(0,10)!=="2026-11-19"||digest(d.xml)!==d.sha256)
      throw Error("Different Treasury source");
    hashes.push(d.sha256);
    const y=treasuryYieldPoints(d.xml,year,year+"-12-31");
    levels.push(...alignNominalYields(y).filter(r=>r[0]<="2026-11-02"));
  }
  const source=digest(JSON.stringify(hashes));
  if(source!=="baec668c9a976a8dfb724dcdc04034a6112cf0d4f5fab9aeeb85f277cf403ad0" ||
    controlHash!=="23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c")
    throw Error("Unknown historical sample");
  const curves=priorCurves(levels),prices=await prelaunchPrices(root);
  return {source,curves,prices};
}

async function run(){
  const {source,curves,prices}=await controls();
  const days=curves.slice(401).map(c=>c.target);
  const info={method:"treasury-risk-v1",design:riskDesign,source,controlHash,
    first:days[0],last:days.at(-1),training:400,dates:days.length,funds:prices.map(p=>p.fund)};
  if(args[0]==="--check-inputs")return info;
  const original=await readResearchReceipt(file);
  if((args[0]==="--score")===(original!==null))
    throw Error(original ? "Original score exists. Replay without --score." : "No private score to compare");
  const evaluation=events.map(event=>{
    const groups=prices.map(({fund,prices,hash})=>{
      const rows=studyCases(fund,prices,curves,event);
      return {fund,hash,predictions:riskForecasts(rows)};
    });
    return {event,groups,results:[...groups.map(r=>scoreRisk([r])),scoreRisk(groups)]};
  });
  const outcome={...info,days,evaluation};
  if(!original){
    await durableDirectory(dirname(file),0o700);
    await durableJSON(file,outcome,true);
  }
  if(!isDeepStrictEqual(outcome,original??await readResearchReceipt(file)))
    throw Error("Private Treasury result does not reproduce");
  return {...info,results:evaluation.map(({event,results})=>({event,results})),digest:digest(JSON.stringify(outcome))};
}
const release=await acquirePublicationLock(root,"treasury-rate-research");
let failure:{error:unknown}|undefined;
try{console.log(JSON.stringify(await run()));}
catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release);}
