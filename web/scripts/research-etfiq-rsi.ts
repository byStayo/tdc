/** Offline only. Freeze once, then reproduce the exact calculations without accessing any live result. */
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {firstRsiTarget,rsiCases,rsiEvidence,rsiSession} from "../lib/consensus/etfiq-rsi-study.ts";
import {savedTechnicals} from "../lib/consensus/etfiq-technical-source.ts";
import {digest} from "../lib/consensus/history.ts";
import {controlHash,prelaunchPrices} from "../lib/consensus/prelaunch-domestic-prices.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";

const args=process.argv.slice(2);
if(args.length>1||args.length===1&&args[0]!=="--score")throw Error("Expected [--score]");
const root=fileURLToPath(new URL("../",import.meta.url));
const protocol="df03c5094f00ae55fbbd39535595331ecc724347f026e2c32d9583d0f2e4d899";
const source="46bde57f1df321fd2830ec4b3bf866655352dd438f2a1d9953144bf24a61f55b";
const file=join(root,".consensus/private-research/etfiq-rsi-v1/score.json");
const release=await acquirePublicationLock(root,"etfiq-rsi-study");
let failure:{error:unknown}|undefined;
try{
  const receipt=await savedTechnicals(root,rsiSession,new Date().toISOString());
  const guide=await readFile(join(root,"docs/ETFIQ_TECHNICALS.md"));
  if(createHash("sha256").update(guide).digest("hex")!==protocol||receipt?.sha256!==source)
    throw Error("Historical method or ETFIQ inputs changed");
  const results=(await prelaunchPrices(root)).map(({fund,prices,hash},i)=>{
    const observed=receipt.data.readings[i];
    if(observed.row.fund!==fund)throw Error("Incorrect ETFIQ order");
    const sample=rsiCases(observed.rsi,prices.filter(bar=>bar.session>=firstRsiTarget));
    return {fund,priceHash:hash,pairHash:digest(sample),...rsiEvidence(sample)};
  });
  const out={method:"etfiq-rsi-v1",protocol,source,controlHash,results};
  if(args.length){
    await durableDirectory(dirname(file),0o700);
    await durableJSON(file,out,true);
  }
  const original=await readResearchReceipt(file);
  if(!isDeepStrictEqual(out,original))throw Error("Different or absent historical result");
  console.log(JSON.stringify(out));
}catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
