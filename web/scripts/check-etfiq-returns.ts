import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {collectMonth,reviewMonth} from "../lib/consensus/etfiq-return-source.ts";
import {priorRegularDay} from "../lib/consensus/regular-daily-delivery.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2),capture=args[0]==="--capture";
if(args.length>1 || (args.length&&!capture&&!/^\d{4}-\d{2}-\d{2}$/.test(args[0])))
  throw Error("Usage: consensus:compare-etfiq-returns [-- --capture | YYYY-MM-DD]");

const release=await acquirePublicationLock(root,"etfiq-return-check");
let failure;
try{
  const day=capture?(await collectMonth(root)).data.series.through:
    args[0]??priorRegularDay(new Date().toISOString());
  const report=await reviewMonth(root,day,new Date().toISOString());
  if(report){
    console.log(JSON.stringify({order:["benchmark","+2 daily","-2 daily"],...report},null,2));
    if(report.reviewed!==5||report.matched!==5)process.exitCode=2;
  }else{
    console.log("No ETFIQ comparison captured for "+day);
    process.exitCode=2;
  }
}catch(error){
  failure={error};
  throw error;
}finally{
  await finishPublicationLock(release,failure);
}
