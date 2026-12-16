import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {openingGap} from "../lib/consensus/opening-gap.ts";
import {dailyRuleBoard} from "../lib/consensus/daily-rule-board.ts";
import {recentOpenings} from "../lib/consensus/opening-history.ts";
import {deliverySteps} from "../lib/consensus/opening-delivery.ts";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";

const history=process.argv.length===3 && process.argv[2]==="--history";
if(process.argv.length!==2 && !history)throw Error("Usage: consensus:check-opening [--history]");
const root=fileURLToPath(new URL("../",import.meta.url));
const release=await acquirePublicationLock(root,"check-opening");
let failure;
try{
  const {id}=JSON.parse(await readFile(new URL("../lib/consensus/current.json",import.meta.url),"utf8"));
  const board=await dailyRuleBoard(root,id,new Date().toISOString());
  const d=board.delivery;
  if(!d)throw Error("Extend the reviewed exchange calendar before checking the next opening");
  const openings=history?await recentOpenings(root, board):undefined;
  const {rows,...details}=d;
  const publicationGap=openingGap(d.target,board.asOf);
  const actions=Object.entries(deliverySteps).flatMap(([step,message])=>{
    const checks=rows.filter(r=>r.step===step).map(({rule,family,scope,instrument})=>({rule,family,scope,instrument}));
    return checks.length?[{step,message,checks}]:[];
  });
  console.log(JSON.stringify({edition:id,asOf:board.asOf,...details,
    publicationGap,needsAttention:!!publicationGap || d.needsAttention,
    editionAction:publicationGap?.action ?? (d.confirmationDue?deliverySteps.confirm:null),
    registered:board.registered,verified:board.verified,predates:board.predates,eligible:board.eligible,
    enrolled:board.enrolled,actions,openings},null,2));
  if(publicationGap || d.needsAttention || openings==="review" || openings?.some(row=>row.proof!=="confirmed"))process.exitCode=2;
}catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
