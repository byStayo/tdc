import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {captureIex} from "../lib/consensus/iex-source.ts";
const root=fileURLToPath(new URL("../",import.meta.url));
const [day,flag,...extra]=process.argv.slice(2);
if(!day||extra.length||(flag&&flag!=="--free-only"))throw Error("Use a date or history, optionally followed by --free-only");
const release=await acquirePublicationLock(root,"private-iex-hours");
let failure:{error:unknown}|undefined;
try {
  const report=await captureIex(root,day,{live:flag==="--free-only"});
  console.log(JSON.stringify(report));
  if(report.status!=="checked") process.exitCode=2;
} catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
