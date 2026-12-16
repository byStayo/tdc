/** Manual diagnostic. No prices or labels, no routine reads after a failed screen. */
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { collectPairs, pairAvailability, pairWindow, readPairs } from "../lib/consensus/paired-flow-source.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2),capture=args.length===1&&args[0]==="--capture";
if(args.length&&!capture)throw Error("Usage: consensus:pair-delivery [-- --capture]");
const release=await acquirePublicationLock(root,"pair-flow-delivery");
let failure;
try {
  const at=new Date().toISOString();
  const day=pairWindow(at)?.target;
  const file=day&&(capture?await collectPairs(root,day):await readPairs(root,day,at));
  if(!file) {
    console.log(day?"No saved comparison for "+day:"Outside a full-session morning");
    process.exitCode=2;
  } else {
    const coverage=pairAvailability(file,new Date().toISOString());
    console.log(JSON.stringify({source:"ETFIQ https://etfiq.com/flows/",...coverage,votesAdded:0},null,2));
    if(coverage.complete!==5)process.exitCode=2;
  }
} catch(error){
  failure={error};
  throw error;
} finally {
  await finishPublicationLock(release,failure);
}
