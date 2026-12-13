import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { screenCurrentReports, verifyFilingInputs } from "../lib/consensus/sec-filing-study.ts";

const args=process.argv.slice(2);
if (args.length && (args.length!==1 || !["--seal","--inputs"].includes(args[0])))
  throw Error("Expected [--inputs | --seal]");
const root=fileURLToPath(new URL("../",import.meta.url));
const lock=await acquirePublicationLock(root,"private-sec-current-reports");
let failure;
try {
  if(args[0]==="--inputs") {
    const {features,inventory}=await verifyFilingInputs(root);
    console.log(JSON.stringify({...inventory,pairs:features.length}));
  } else console.log(JSON.stringify(await screenCurrentReports(root,args[0]==="--seal")));
} catch (error) {
  failure={error};
  throw error;
} finally {
  await finishPublicationLock(lock,failure);
}
