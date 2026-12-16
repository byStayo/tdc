import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { collectVolatilityPairs, readVolatilityPairs } from "../lib/consensus/volatility-pair-source.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.length>1||args.length&&args[0]!=="--collect")throw Error("Expected [--collect]");
if(args.length){
  const release=await acquirePublicationLock(root,"volatility-pair-check");
  let failure;
  try{
    const report=await collectVolatilityPairs(root);
    console.log(JSON.stringify(report));
    if(report.status!=="paired"||report.failed.length)process.exitCode=2;
  }catch(error){failure={error};throw error;}
  finally{await finishPublicationLock(release,failure);}
}else{
  const report=await readVolatilityPairs(root,new Date().toISOString());
  console.log(JSON.stringify(report??{status:"missing"}));
  if(report?.status!=="paired")process.exitCode=2;
}
