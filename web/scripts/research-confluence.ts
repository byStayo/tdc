import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { digest, verifyPublicationTree } from "../lib/consensus/history.ts";
import { boundary } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { studyDirectory } from "../lib/consensus/confluence-inputs.ts";
import { evaluateConfluence } from "../lib/consensus/confluence-study.ts";
import { prepareConfluence } from "./confluence-calendar.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if (args.length>1 || (args.length && !["--inputs","--seal"].includes(args[0])))
  throw Error("Use --inputs first, --seal to score, or no flag for an offline replay");

async function run() {
  const {history}=await verifyPublicationTree(root);
  if (history[0]?.issuedAt!==boundary) throw Error("Different launch boundary");
  const file=(name:string)=>join(root,studyDirectory,name+".json");
  const writeOnce=async(name:string,value:unknown,allow:boolean)=>{
    const held=await readResearchReceipt<unknown>(file(name));
    if (held) {
      if (!isDeepStrictEqual(held,value)) throw Error("Changed confluence evidence in "+name);
    } else if (allow) await durableJSON(file(name),value,true);
    else throw Error("Missing confluence evidence in "+name);
  };
  const prepared=await prepareConfluence(root);
  if (prepared.manifest.inputs!=="160b4f260eec759988a469a7e99806ddeeb29130f36644b45f67b9ffe608378c")
    throw Error("Different pre-outcome confluence inputs");
  await writeOnce("inputs",prepared,args[0]==="--inputs");
  const {inputs,counts,releases}=prepared.manifest;
  if (args[0]==="--inputs") return {status:"inputs_only",inputs,counts,releases};
  const {details,summary}=await evaluateConfluence(root,prepared);
  await writeOnce("predictions",details,args[0]==="--seal");
  await writeOnce("comparison",summary,args[0]==="--seal");
  return {status:"offline_private_research",hash:digest(summary),counts,releases,
    funds:summary.results.map(({fund,hits,ties,testUp,brier,controls,pass})=>({fund,hits,ties,testUp,brier,controls,pass})),
    average:summary.average};
}

const unlock=await acquirePublicationLock(root,"private-prelaunch-confluence");
let failure;
try {
  console.log(JSON.stringify(await run()));
} catch(error) {
  failure={error};throw error;
} finally {
  await finishPublicationLock(unlock,failure);
}
