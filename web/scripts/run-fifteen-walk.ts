/** Private walk-forward fitting and replay, with no access to the live ledger. */
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {lstat,readFile} from "node:fs/promises";
import {isDeepStrictEqual} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {sha} from "../lib/consensus/confluence-inputs.ts";
import {digest} from "../lib/consensus/history.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {walkPath,walkGroup} from "../lib/consensus/fifteen-walk-data.ts";
import {replayWalk, type WalkPanel} from "../lib/consensus/fifteen-walk.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const destination=join(root,walkPath);
const [mode,...other]=process.argv.slice(2);
if(other.length || mode && !["--forecast","--score"].includes(mode))
  throw Error("Expected --forecast, --score, or no arguments to reproduce the records");

async function record(name:string,value:unknown,allow:boolean) {
  const path=join(destination,name+".json");
  const saved=await readResearchReceipt(path);
  if(saved===null && allow) {
    if(Buffer.byteLength(JSON.stringify(value,null,2))>=4_000_000)throw Error("Study receipt exceeds storage limit");
    await durableJSON(path,value,true);
  }
  if(!isDeepStrictEqual(value,await readResearchReceipt(path)))throw Error("Missing or changed "+name+" file");
}

async function run(){
  const {identity,group}=await walkGroup(root);
  if(mode==="--forecast")await durableDirectory(destination,0o700);
  const stat=await lstat(destination);
  if(!stat.isDirectory() || stat.mode&0o077 || (process.getuid&&stat.uid!==process.getuid()))
    throw Error("Expected private walk-forward folder");
  const code=await Promise.all(["fifteen-walk","fifteen-walk-data","learning","model"].map(async name=>
    sha(await readFile(join(root,"lib/consensus",name+".ts")))));
  const start=performance.now();
  let panel:WalkPanel[];
  if(mode==="--score") {
    const saved=await readResearchReceipt<{identity:typeof identity;code:string[];panel:WalkPanel[]}>(
      join(destination,"predictions.json"));
    if(!saved || !isDeepStrictEqual(identity,saved.identity) || !isDeepStrictEqual(code,saved.code))
      throw Error("No matching record of earlier forecasts");
    panel=saved.panel;
  } else {
    panel=group.map(g=>{
      const result=replayWalk(g);
      console.error(g.fund+" completed "+result.folds.length+" folds after "+Math.round((performance.now()-start)/1000)+" seconds");
      return result;
    });
  }
  const predictions={identity,code,panel};
  await record("predictions",predictions,mode==="--forecast");
  const sealed=digest(predictions);
  if(mode==="--forecast")return {status:"private_forecasts_only",forecasts:sealed,days:panel[0].days.length,funds:panel.length};
  const {scoreWalk}=await import("../lib/consensus/fifteen-walk-score.ts");
  const summary=scoreWalk(panel,group);
  const result={identity,forecasts:sealed,summary};
  await record("comparison",result,mode==="--score");
  return {status:"private_research_only",sha256:digest(result),funds:panel.length,days:panel[0].days.length,
    tests:summary.rows.length,liveVotesAdded:0,settlements:0};
}
const unlock=await acquirePublicationLock(root,"historical-walk-forward");
let failure;
try {console.log(JSON.stringify(await run()));}
catch(error){failure={error};throw error;}
finally{await finishPublicationLock(unlock,failure);}
