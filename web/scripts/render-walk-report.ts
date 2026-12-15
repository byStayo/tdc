import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {renderWalkReport} from "../lib/consensus/private-fifteen-walk.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.length && (args.length!==1||args[0]!=="--check"))throw Error("Expected --check or no arguments");
const unlock=await acquirePublicationLock(root,"private-historical-replay");
let failure;
try {
  const {data,file}=await renderWalkReport(root,args.length===1);
  console.log(JSON.stringify({file,dates:data.summary.dates,funds:data.panel.length,
    familyTests:data.summary.rows.slice(0,-1).flatMap(r=>r.families).length,liveVotesAdded:0}));
} catch(error){failure={error};throw error;}
finally{await finishPublicationLock(unlock,failure);}
