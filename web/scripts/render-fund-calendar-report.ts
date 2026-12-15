import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {renderFundCalendar} from "../lib/consensus/private-fund-calendar.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.length&&(args.length!==1||args[0]!=="--check"))throw Error("Expected --check or no arguments");
const release=await acquirePublicationLock(root,"private-fund-calendar-report");
let failure;
try{
  const {data,file}=await renderFundCalendar(root,args.length===1);
  const tests=data.funds.flatMap(f=>f.tests);
  console.log(JSON.stringify({file,dates:data.flags.length,funds:data.funds.length,
    forecasts:tests.length,additional:tests.filter(d=>d.extra).length,
    calls:tests.reduce((n,d)=>n+d.calls.length,0),liveVotesAdded:0}));
}catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
