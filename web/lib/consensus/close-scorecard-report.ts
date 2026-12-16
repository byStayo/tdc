import {createHash,randomUUID} from "node:crypto";
import {lstat,open,readFile,rename,unlink} from "node:fs/promises";
import {join} from "node:path";
import {acquirePublicationLock,finishPublicationLock} from "../publication-lock.ts";
import {durableDirectory,syncDirectory} from "../publication-storage.ts";
import {loadCloseScorecard} from "./close-scorecard-source.ts";
import {scorecardMethod,type PrivateScorecard} from "./close-scorecard.ts";
import {rangeInstant} from "./regular-session-range.ts";

const marker="<!doctype html>\n<!-- Private Daily Consensus closing comparison -->";
const payload=/<script type="application\/json" id="evidence">([^<]+)<\/script>/;
const allowed=new Set(("method scope panel asOf verified dates families settlements settled session edition issuedAt observedAt openAt closeAt checkedAt rows "+
  "fund actual call publishedMatch balance matches paired baseline cells positive negative neutral measured pending net id kind score rule result label openingComparisons recordedAt issued full pair fullRight issuedRight alwaysUpRight").split(" "));

export function renderCloseHtml(template:string,report:PrivateScorecard) {
  const codes=[...template.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if(!template.startsWith(marker) || codes.length!==1 || template.split("%%HASH%%").length!==2 ||
    !template.includes('id="evidence">%%DATA%%</script>') || template.split("%%DATA%%").length!==2 ||
    report.method!==scorecardMethod || report.scope!=="private_training_prefix" || !report.dates.length)
    throw Error("Unexpected private closing report template or data");
  const codeHash=createHash("sha256").update(codes[0][1]).digest("base64");
  // The file must never embed an original, a return, a source path or text.
  const compact=JSON.stringify(report,function(k,value){
    if(k && !Array.isArray(this) && !allowed.has(k))throw Error("Unexpected field in closing comparison");
    return value;
  }).replaceAll("<","\\u003c");
  return template.replace("%%HASH%%",()=>codeHash).replace("%%DATA%%",()=>compact);
}

async function directory(path:string,privateMode=true){
  const entry=await lstat(path);
  if(!entry.isDirectory() || (entry.mode & (privateMode?0o077:0o022)) ||
    (process.getuid && entry.uid!==process.getuid()))throw Error("Unprotected scorecard directory");
}

async function priorFile(path:string){
  const stat=await lstat(path).catch(err=>{
    if(err.code!=="ENOENT")throw err;
    return null;
  });
  if(!stat)return null;
  if(!stat.isFile() || stat.nlink!==1 || (stat.mode & 0o077) || (process.getuid && stat.uid!==process.getuid()))
    throw Error("Unsafe closing scorecard");
  const html=await readFile(path,"utf8");
  if(!html.startsWith(marker) || !payload.test(html))throw Error("Unrecognized closing scorecard");
  return html;
}

export async function saveClosingPage(root:string,template:string,report:PrivateScorecard,verify:boolean){
  const base=join(root,".consensus"),research=join(base,"private-research"),dir=join(research,"closing-cards-v1");
  const file=join(dir,"index.html");
  await directory(base,false);
  await directory(research);
  if(!verify)await durableDirectory(dir,0o700);
  await directory(dir);
  const old=await priorFile(file);
  if(verify){
    if(!old)throw Error("Closing scorecard not saved");
    const {asOf}=JSON.parse(old.match(payload)![1]);
    const data={...report,asOf};
    if(!rangeInstant(asOf) || asOf>report.asOf || report.dates.some(d=>d.closeAt>=asOf || (d.checkedAt && d.checkedAt>asOf)) ||
      old!==renderCloseHtml(template,data))throw Error("Stale or altered closing comparison");
    return {file,data};
  }
  const next=renderCloseHtml(template,report);
  const temporary=file+"."+randomUUID()+".tmp";
  const stream=await open(temporary,"wx",0o600);
  try {
    try{await stream.writeFile(next);await stream.sync();}finally{await stream.close();}
    if(await priorFile(file)!==old)throw Error("Concurrent scorecard edit");
    await rename(temporary,file);
    await syncDirectory(dir);
  } finally {
    await unlink(temporary).catch(err=>{if(err.code!=="ENOENT")throw err;});
  }
  if(await priorFile(file)!==next)throw Error("Scorecard verification failed");
  return {file,data:report};
}

export async function closeScorecard(root:string,verify:boolean){
  const release=await acquirePublicationLock(root,"private-close-scorecard");
  let failure:{error:unknown}|undefined;
  try{
    const data=await loadCloseScorecard(root);
    const template=await readFile(join(root,"lib/consensus/close-scorecard.html"),"utf8");
    return await saveClosingPage(root,template,data,verify);
  } catch(error) {
    failure={error};
    throw error;
  } finally {
    await finishPublicationLock(release,failure);
  }
}

// Navigation only. This checks that the offline file was rendered from the current
// template. Replaying the evidence is deliberately reserved for --verify/--write.
export async function savedClosingCardAt(root:string,asOf:string){
  try {
    const base=join(root,".consensus"),parent=join(base,"private-research"),dir=join(parent,"closing-cards-v1");
    await directory(base,false);
    await directory(parent);
    await directory(dir);
    const saved=await priorFile(join(dir,"index.html"));
    if(!saved)return null;
    const report=JSON.parse(saved.match(payload)![1]);
    if(!rangeInstant(asOf)||!rangeInstant(report.asOf)||report.asOf>asOf)return null;
    const template=await readFile(join(root,"lib/consensus/close-scorecard.html"),"utf8");
    return saved===renderCloseHtml(template,report)?report.asOf as string:null;
  }catch{return null;}
}
