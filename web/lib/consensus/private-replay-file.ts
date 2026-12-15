/** Publisher-only HTML with a single locally hashed script and no network dependencies. */
import { createHash, randomUUID } from "node:crypto";
import { lstat, open, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { lockedBytes } from "./confluence-inputs.ts";
import { syncDirectory } from "../publication-storage.ts";

export const ownerOnly=(stat:{uid:number;mode:number})=>
  !(stat.mode&0o077)&&(!process.getuid||stat.uid===process.getuid());

export function privateReplayMarkup(template:string,display:object){
  const scripts=[...template.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if(scripts.length!==1||template.split("%%DATA%%").length!==2||template.split("%%HASH%%").length!==2)
    throw Error("Unexpected report template");
  const digest=createHash("sha256").update(scripts[0][1]).digest("base64");
  const packet=JSON.stringify(display).replaceAll("<","\\u003c");
  const result=template.replace("%%HASH%%",digest).replace("%%DATA%%",()=>packet);
  if(Buffer.byteLength(result)>1_000_000)throw Error("Unexpected report size");
  return result;
}

async function existing(file:string){
  try {
    const stat=await lstat(file);
    if(!stat.isFile()||!ownerOnly(stat)||stat.nlink!==1||stat.size>1_000_000)
      throw Error("Cannot replace an unrecognized report");
  } catch(e) {
    if((e as NodeJS.ErrnoException).code==="ENOENT")return null;
    throw e;
  }
  return (await lockedBytes(file)).toString("utf8");
}

export async function reportMatches(file:string,expected:string){
  try {return await existing(file)===expected;}
  catch{return false;}
}

/** Called under the publication lock after validating the original packet. */
export async function installReplay(file:string,html:string,signature:string,checkOnly:boolean){
  const directory=dirname(file);
  const folder=await lstat(directory);
  if(!folder.isDirectory()||!ownerOnly(folder))throw Error("Expected a private report folder");
  const marker="<!doctype html>\n<!-- "+signature+" -->\n";
  if(!html.startsWith(marker)||Buffer.byteLength(html)>1_000_000)throw Error("Unexpected private template");
  const prior=await existing(file);
  if(prior===html)return;
  if(checkOnly)throw Error("Private report needs regeneration");
  if(prior!==null&&!prior.startsWith(marker))throw Error("Cannot replace an unrecognized report");
  const tmp=file+"."+randomUUID()+".tmp";
  const output=await open(tmp,"wx",0o600);
  try {
    try {await output.writeFile(html);await output.sync();}finally{await output.close();}
    if(await existing(file)!==prior)throw Error("Report changed while rendering");
    await rename(tmp,file);
    await syncDirectory(directory);
  }finally {
    await unlink(tmp).catch((e:NodeJS.ErrnoException)=>{if(e.code!=="ENOENT")throw e;});
  }
  if(!await reportMatches(file,html))throw Error("Could not verify owner report");
}
