import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { sentisenseCredential } from "../lib/consensus/sentisense.ts";
import { captureXTone } from "../lib/consensus/sentisense-x-tone.ts";
import { captureSocialContinuity, captureSourceCoverage } from "../lib/consensus/sentisense-social.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const scheduled=process.argv.length===3 && process.argv[2]==="--scheduled";
const session=process.argv.length===3 && process.argv[2]==="--session";
const continuity=process.argv.length===3 && process.argv[2]==="--continuity";
const xTone=process.argv.length===3 && process.argv[2]==="--x-tone";
if(!scheduled && !continuity && !session && !xTone && process.argv.length!==2)throw Error("Use collect-sentisense-social-private.ts [--scheduled | --session | --continuity | --x-tone]");

// The daily runner never provisions an account or uses a temporary preview.
const credential=await sentisenseCredential(join(root,".consensus/private-sentisense"));
if(!credential.apiKey || (scheduled && credential.access!=="configured")){
  console.log(JSON.stringify({status:"no_configured_social_access"}));
  if(!scheduled)process.exitCode=2;
} else {
  // Leave room for the concurrent options feed within the free 30/minute limit.
  const pace=credential.access==="configured" ? 2600 : 6500;
  const options={pause:async()=>{await wait(pace);}};
  function show(result:{status:string}) {
    console.log(JSON.stringify(result));
    if(result.status==="partial"||result.status==="unavailable"||result.status==="closing")process.exitCode=2;
  }
  if(!continuity && !xTone && !session)show(await captureSourceCoverage(root,credential.apiKey,options));
  if(session||scheduled){
    if(scheduled)await wait(pace);
    show(await captureSourceCoverage(root,credential.apiKey,options,"session"));
  }
  if(continuity||scheduled){
    if(scheduled)await wait(pace);
    show(await captureSocialContinuity(root,credential.apiKey,options));
  }
  if(xTone||scheduled){
    if(scheduled)await wait(pace);
    show(await captureXTone(root,credential.apiKey,options));
  }
}
