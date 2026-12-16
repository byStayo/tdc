import {fileURLToPath} from "node:url";
import {setTimeout as wait} from "node:timers/promises";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {fetchEarlier} from "../lib/consensus/fifteen-extension.ts";
import {earlierRequests,freeAccountRoute,historyOriginal,missingOriginal,requests} from "../lib/consensus/fifteen-history.ts";
import {SourceTransportError} from "../lib/consensus/source-failure.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const flags=process.argv.slice(2);
const earlier=flags.includes("--earlier");
const online=flags.includes("--collect");
if(flags.length!==Number(earlier)+Number(online))throw Error("Use --collect for free capture, --earlier for the 2024 addition, or no flag to replay");
const pages=earlier?earlierRequests:requests;
const isBars=(key:string)=>key.startsWith("UTC")||freeAccountRoute(key);

async function run(){
  const pending:typeof requests=[];
  let previous=0;
  for(const request of pages){
    const doc=await historyOriginal(root,request.fund,request.key);
    if(!doc)pending.push(request);
    else if(isBars(request.key))previous=Math.max(previous,Date.parse(doc.retrievedAt));
  }
  const missing=pending.length;
  if(missing && !online)process.exitCode=2;
  if(online){
    // One request in flight. Leave over 30 seconds between dated bar requests.
    while(pending.length){
      const next=previous+34_000-Date.now();
      let i=next>0 ? pending.findIndex(p=>!isBars(p.key)) : 0;
      if(i===-1){await wait(next);i=0;}
      const {fund,key}=pending[i];
      try{
        if(freeAccountRoute(key))await fetchEarlier(root,fund,key);
        else await missingOriginal(root,fund,key,fetch);
      }catch(error){
        console.error(JSON.stringify({fund,key,failed:error instanceof SourceTransportError?error.message:"input needs review"}));
        throw error;
      }
      if(isBars(key))previous=Date.now();
      pending.splice(i,1);
      if(pending.length%10===0)console.error(JSON.stringify({remaining:pending.length}));
      if(pending.length)await wait(4000);
    }
  }
  return {sources:pages.length,reused:pages.length-missing,collected:missing-pending.length,missing:pending.length};
}

const release=await acquirePublicationLock(root,"fifteen-private-history");
let failure;
try{ console.log(JSON.stringify(await run())); }
catch(error){failure={error};process.exitCode=1;}
finally{await finishPublicationLock(release,failure);}
