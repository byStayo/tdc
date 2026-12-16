import {checkSocialTone} from "../lib/consensus/private-social-status.ts";
import {fileURLToPath} from "node:url";

if(process.argv.length!==2) throw Error("Usage: npm run consensus:check-social-tone");
const check=await checkSocialTone(fileURLToPath(new URL("../",import.meta.url)));
console.log(JSON.stringify(check ?? {status:"no_current_private_sample"}));
if(!check) process.exitCode=2;
