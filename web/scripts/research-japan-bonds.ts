import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {screenJapanBonds} from "../lib/consensus/japan-bond-study.ts";

const args=process.argv.slice(2);
if(args.length && (args.length!==1 || args[0]!=="--seal"))throw Error("Expected [--seal]");
const root=fileURLToPath(new URL("../",import.meta.url));
const release=await acquirePublicationLock(root,"private-japan-bond-study");
let failure;
try{
  console.log(JSON.stringify(await screenJapanBonds(root,args.length===1)));
}catch(error){
  failure={error};throw error;
}finally{
  await finishPublicationLock(release,failure);
}
