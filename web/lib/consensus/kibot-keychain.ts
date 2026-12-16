/** Dedicated publisher binding. Only the interactive owner setup creates
 * entries. Existing environment and private file installs stay supported. */
import childProcess from "node:child_process";
import {randomBytes} from "node:crypto";

type Slot = "user" | "password";
export type KibotBinding = {storage:"macos-keychain-v1"; reference:string};
export const newKibotBinding = ():KibotBinding => ({storage:"macos-keychain-v1",reference:randomBytes(16).toString("hex")});
export function isKibotBinding(input:unknown):input is KibotBinding {
  const s=input as Partial<KibotBinding>|undefined;
  return s?.storage==="macos-keychain-v1" && Object.keys(s).sort().join()==="reference,storage" &&
    typeof s.reference==="string" && /^[a-f0-9]{32}$/.test(s.reference);
}
const security="/usr/bin/security";
function item(binding:KibotBinding,slot:Slot){
  if(!isKibotBinding(binding) || !["user","password"].includes(slot))throw Error("Invalid Kibot binding");
  return ["-s","com.bystayo.daily-consensus.kibot."+slot,"-a",binding.reference];
}

export function keychainLogin(binding:KibotBinding){
  const get=(slot:Slot)=>{
    try {
      // Never inherit stdout or stderr. Errors from execFile can contain both.
      const result=childProcess.execFileSync(security,["find-generic-password",...item(binding,slot),"-w"],
        {encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:8_000,maxBuffer:4096});
      return result.replace(/\r?\n$/,"");
    } catch { throw Error("Kibot Keychain item unavailable"); }
  };
  return {user:get("user"),password:get("password")};
}

/** Prompt only on the publisher Mac. The keychain utility itself handles
 * both inputs, so neither value is a process argument or a terminal echo. */
export function ownerKeychain(){
  if(process.platform!=="darwin" || !process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY)
    throw Error("Open setup in Terminal on the publisher Mac.");
  return {
    create(binding:KibotBinding,slot:Slot){
      console.log(slot==="user" ? "Enter your Kibot API username at the hidden password prompt." :
        "Now enter your Kibot API password at the hidden prompt.");
      const r=childProcess.spawnSync(security,["add-generic-password",...item(binding,slot),"-l",
        "The Daily Consensus · Kibot "+slot,"-w"],{stdio:"inherit"});
      if(r.status!==0 || r.error)throw Error("Keychain did not save the new item.");
    },
    remove(binding:KibotBinding,slot:Slot){
      const r=childProcess.spawnSync(security,["delete-generic-password",...item(binding,slot)],
        {stdio:"ignore",timeout:8_000});
      if(r.status!==0 || r.error)throw Error("Check the newly created items in Keychain Access.");
    }
  };
}
