import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {fundingStudy} from "../lib/consensus/funding-dispersion-study.ts";

const args=process.argv.slice(2);
if(args.length>1 || (args.length && !["--capture","--seal"].includes(args[0])))
  throw Error("Expected [--capture | --seal]");
const root=fileURLToPath(new URL("../",import.meta.url));
const release=await acquirePublicationLock(root,"private-iwm-funding-study");
let failure;
try {
  const mode=args[0]==="--capture"?"capture":args[0]==="--seal"?"seal":"replay";
  console.log(JSON.stringify(await fundingStudy(root,mode)));
} catch(error) {
  failure={error};throw error;
} finally {
  await finishPublicationLock(release,failure);
}
