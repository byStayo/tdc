import { measuredSentiSense, readSentiSenseUsage, scheduledSocialPlan } from "../lib/consensus/sentisense-usage.ts";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { sentisenseCredential } from "../lib/consensus/sentisense.ts";
import { captureXTone } from "../lib/consensus/sentisense-x-tone.ts";
import { captureSocialContinuity, captureSourceCoverage, coverageWindow, tradingCoverageWindow } from "../lib/consensus/sentisense-social.ts";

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
  const at=new Date().toISOString();
  const usage=scheduled ? await readSentiSenseUsage(root,at).catch(()=>{
    console.error("Private request counter unavailable. Check owner-only files.");
    return null;
  }) : null;
  const distinct=scheduled && tradingCoverageWindow(at).day!==coverageWindow(at).day;
  const plan=scheduled ? scheduledSocialPlan(at,usage,distinct) : undefined;
  if(plan && (!plan.daily || (distinct && !plan.session) || !plan.continuity || plan.xRequests<20))
    console.log(JSON.stringify({status:"free_requests_reserved_for_openings",basis:usage?.reserve?"recent_free_limit":usage?"local_attempts":"counter_unavailable",reserve:usage?.reserve,plan}));
  const options={...measuredSentiSense(root),pause:async()=>{await wait(pace);}};
  function show(result:{status:string}) {
    console.log(JSON.stringify(result));
    if(result.status==="partial"||result.status==="unavailable"||result.status==="closing")process.exitCode=2;
  }
  if(!continuity && !xTone && !session && (!plan||plan.daily))show(await captureSourceCoverage(root,credential.apiKey,options));
  if(session||(scheduled && (!plan||plan.session))){
    if(scheduled)await wait(pace);
    show(await captureSourceCoverage(root,credential.apiKey,options,"session"));
  }
  if(continuity||(scheduled && (!plan||plan.continuity))){
    if(scheduled)await wait(pace);
    show(await captureSocialContinuity(root,credential.apiKey,options));
  }
  if(xTone||(scheduled && (!plan||plan.xRequests))){
    if(scheduled)await wait(pace);
    show(await captureXTone(root,credential.apiKey,{...options,maxRequests:plan?.xRequests}));
  }
}
