import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {prepareRegularCharts} from "../lib/consensus/regular-chart-source.ts";

const args=process.argv.slice(2);
if(args.length>1||args.length===1&&!["--free-only","--check"].includes(args[0]))
  throw Error("Expected [--free-only|--check]");
const root=fileURLToPath(new URL("../",import.meta.url));
const release=await acquirePublicationLock(root,"regular-charts");
let failure;
try{
  const result=await prepareRegularCharts(root,{live:args[0]==="--free-only",
    dryRun:args[0]==="--check",signal:AbortSignal.timeout(55_000)});
  console.log(JSON.stringify(result));
  if(result.checked!==5)process.exitCode=2;
}catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
