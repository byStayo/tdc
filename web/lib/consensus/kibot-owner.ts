import {lstat, unlink} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {acquirePublicationLock, finishPublicationLock} from "../publication-lock.ts";
import {durableDirectory, durableJSON, syncDirectory} from "../publication-storage.ts";
import {kibotPrimaryPolicy, registerKibotPrimary, type PrimaryPolicy} from "./kibot-eod-primary.ts";
import {newKibotBinding, isKibotBinding, ownerKeychain, type KibotBinding} from "./kibot-keychain.ts";
import {exchangeSession, hasReviewedCalendar} from "./exchange-calendar.ts";
import {isFullKibotSession} from "./kibot.ts";
import {newYorkDate} from "./time.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

const location=(root:string)=>resolve(root,".consensus/private-kibot/production-credentials.json");
const active=(policy:PrimaryPolicy|null)=>!!policy && policy.changes.at(-1)?.action!=="resume-default";

/** Show the next ordinary opening strictly after the check, without opening
 * the Keychain or making a claim about a subscription's current validity. */
export function kibotChoiceSummary(policy:PrimaryPolicy|null,asOf:string) {
  const decisionAt=policy?.changes.at(-1)?.recordedAt??policy?.registeredAt??null;
  if(!Number.isFinite(Date.parse(asOf)) || new Date(asOf).toISOString()!==asOf || (decisionAt && decisionAt>asOf))
    throw Error("Invalid price selection clock");
  const first=Date.parse(newYorkDate(asOf));
  let nextOpening:string|null=null;
  for(let i=0;i<14;i++){
    const day=new Date(first+i*86_400_000).toISOString().slice(0,10);
    if(!hasReviewedCalendar(day))break;
    const clock=exchangeSession(day);
    if(clock && clock.openAt>asOf && isFullKibotSession(clock.openAt,clock.closeAt)){
      nextOpening=day;
      break;
    }
  }
  return {selected:active(policy),decisionAt,nextOpening};
}

async function existing(path:string) {
  try {return await lstat(path);}
  catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error; return null;}
}

async function vacant(root:string) {
  const path=location(root);
  if(process.env.KIBOT_PRODUCTION_USER!==undefined || process.env.KIBOT_PRODUCTION_PASSWORD!==undefined ||
      await existing(path))throw Error("An existing subscriber configuration takes precedence. Nothing was replaced.");
  const directory=await existing(dirname(path));
  if(directory && (!directory.isDirectory() || directory.uid!==process.getuid?.() || (directory.mode&0o777)!==0o700))
    throw Error("Kibot storage must be an owner-only directory.");
  const before=await kibotPrimaryPolicy(root);
  if(active(before))throw Error("An existing Kibot selection needs its original settings.");
  return before;
}

export type KeychainSetup=ReturnType<typeof ownerKeychain>;

/** No application lock is held while the owner enters credentials. Install
 * only a new binding under the publisher lock, then use the ordinary
 * five-fund package verification and prospective source-choice journal. */
export async function connectKibotOwner(root:string, keychain:KeychainSetup=ownerKeychain()) {
  const path=location(root), binding=newKibotBinding();
  await vacant(root);
  const created:("user"|"password")[]=[];
  let keep=false;
  try {
    for(const slot of ["user","password"] as const){
      keychain.create(binding,slot);
      created.push(slot);
    }
    const release=await acquirePublicationLock(root,"kibot-owner-setup");
    let failure:{error:unknown}|undefined;
    try {
      const before=await vacant(root);
      await durableDirectory(dirname(path),0o700);
      await durableJSON(path,binding,true);
      // If the journal cannot be reconciled, leave this pair available
      // for recovery. Never erase a binding after a committed decision.
      keep=true;
      try {
        const policy=await registerKibotPrimary(root);
        if(!active(policy))throw Error("The package did not cover all five ETFs.");
        return kibotChoiceSummary(policy,new Date().toISOString());
      }catch(error){
        const now=await kibotPrimaryPolicy(root);
        const saved=await readResearchReceipt<KibotBinding>(path);
        if(JSON.stringify(now)===JSON.stringify(before) && isKibotBinding(saved) && saved.reference===binding.reference){
          await unlink(path);
          keep=false;
          await syncDirectory(dirname(path));
        }
        throw error;
      }
    }catch(error){
      failure={error};
      throw error;
    }finally{await finishPublicationLock(release,failure);}
  }finally{
    if(!keep){
      let incomplete=false;
      for(const slot of created.reverse()){
        try {keychain.remove(binding,slot);}catch{incomplete=true;}
      }
      if(incomplete)throw Error("Check the newly created items in Keychain Access.");
    }
  }
}
