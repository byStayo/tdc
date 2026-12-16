import {fileURLToPath} from "node:url";
import {readXTone} from "../lib/consensus/sentisense-x-tone.ts";
const root=fileURLToPath(new URL("../",import.meta.url));
if(process.argv.length!==2)throw Error("This command displays the current private X tone comparison only");
const result=await readXTone(root,new Date().toISOString());
if(!result){
  console.log("No current verified sample. Run npm run consensus:collect-sentisense-social-private -- --x-tone");
  process.exitCode=2;
}else{
  console.log(JSON.stringify(result,null,2));
}
