import {lstat,readFile,readdir} from "node:fs/promises";
import {join} from "node:path";
import {digest,verifyPublicationTree} from "./history.ts";
import {checkedBalances} from "./opening-balance-source.ts";
import {readClosingCheck} from "./closing-checks.ts";
import {assertEvaluationReleaseState} from "./evaluation-transaction.ts";
import {PUBLIC_OUTCOME_INDEX} from "./outcome-ledger.ts";
import {privateScorecard,withPublishedDays,type ScorecardInputs} from "./close-scorecard.ts";
import {verifyPreopenReceipt} from "./preopen-receipt.ts";
import {assertCommittedReservations,readReservations} from "./learning-audit.ts";
import {verifiedPrivateSession} from "./kibot-verified-session.ts";

async function checklist(root:string) {
  const path=join(root,".consensus/private-research/closing-checks");
  const dir=await lstat(path);
  if(!dir.isDirectory() || (dir.mode & 0o077) || (process.getuid && dir.uid!==process.getuid()))
    throw Error("Unsafe closing receipt directory");
  const files=await readdir(path,{withFileTypes:true});
  if(files.some(f=>!f.isFile() || !/^\d{4}-\d\d-\d\d\.json$/.test(f.name)))throw Error("Unexpected closing receipt");
  return files.map(f=>f.name.slice(0,10)).sort();
}

// Caller owns the publication lock. Only the verified session reader can
// access ETF outcomes. It replays source proofs, including the issuer leg.
export async function loadCloseScorecard(root:string) {
  await assertCommittedReservations(root);
  const {snapshots,current,history}=await verifyPublicationTree(root);
  const reservations=await readReservations(root);
  const checkedDates=await checklist(root);
  const asOf=new Date().toISOString();
  const pins=new Map<string,string>();
  const witness:ScorecardInputs["witness"]=async({session,edition})=>{
    const location=join(root,".consensus/private-preopen",session,edition.id+".json");
    const found=await lstat(location).catch(error=>{
      if(error.code!=="ENOENT")throw error;
      return null;
    });
    if(!found)return null;
    const raw=await readFile(join(root,"public/consensus",edition.id+".json"));
    if(digest(JSON.parse(raw.toString("utf8")))!==digest(edition))throw Error("Changed opening edition");
    const preopen=await verifyPreopenReceipt(root,session,edition.id,raw,asOf);
    const check=await readClosingCheck(root,session,edition.id,preopen.observedAt,raw,asOf);
    if(check==="review")throw Error("Recheck the closing receipt on "+session);
    const key=digest({preopen,check});
    if(pins.has(session) && pins.get(session)!==key)throw Error("Closing evidence changed during replay");
    pins.set(session,key);
    return {observedAt:preopen.observedAt,check};
  };
  const report=await privateScorecard({checkedDates,snapshots,reservations,asOf,witness,
    replay:({session})=>verifiedPrivateSession(root,snapshots,session,current.engineVersion,asOf)});
  for(const row of report.dates){
    const edition=snapshots.find(s=>s.id===row.edition)!;
    if(!await witness({session:row.session,edition}))throw Error("Opening witness disappeared during replay");
  }
  if(digest(await checklist(root))!==digest(checkedDates) ||
     digest(await readReservations(root))!==digest(reservations) ||
     digest(JSON.parse(await readFile(join(root,"public/consensus/index.json"),"utf8")))!==digest(history) ||
     digest(JSON.parse(await readFile(join(root,"lib/consensus/current.json"),"utf8")))!==digest(current))
    throw Error("Recheck publication and training evidence");
  await assertEvaluationReleaseState(root);
  const data=withPublishedDays(report,JSON.parse(await readFile(join(root,PUBLIC_OUTCOME_INDEX),"utf8")));
  const openingComparisons=await checkedBalances(root,{snapshots,reservations},data);
  if (openingComparisons.length) data.openingComparisons=openingComparisons;
  return data;
}
