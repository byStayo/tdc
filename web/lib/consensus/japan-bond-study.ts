import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {extendedResearchSession} from "./extended-research-calendar.ts";
import type {SessionPrice} from "./evaluation.ts";
import {digest,verifyPublicationTree} from "./history.ts";
import {internationalDates} from "./international-equity-history.ts";
import {measureInternational} from "./international-equity-study.ts";
import {loadJapanHistory} from "./japan-long-bonds-source.ts";
import {isFullKibotSession} from "./kibot.ts";
import type {TrainingRow} from "./learning.ts";
import {boundary,controlHash,prelaunchPrices} from "./prelaunch-domestic-prices.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {newYorkTimestamp} from "./time.ts";

const policyHash="f6da6e09a537dc7d487f505a3696289927c84aea029faafc302010f2be40361b";
const native=["85710e5037db557a8e1a81455f477c0e07738e3b041c7dda6d7c8248eda15908",
  "d327abd86fe879f48775a7be025c1dc76e66c4968380e734932f6a2b59079ee4"];
const method="prelaunch-japan-long-yields-v1";
type Row={date:string;twenty:number;thirty:number};

export function priorYieldPoints(rows:Row[]) {
  const points:{release:string;end:string;value:number}[]=[];
  for (const [i,r] of rows.entries()) {
    if(!/^\d{4}-\d\d-\d\d$/.test(r.date) || !Number.isFinite(Date.parse(r.date)) ||
       new Date(r.date).toISOString().slice(0,10)!==r.date || r.date<"2022-01-01" ||
       r.date>internationalDates.at(-1)! || (i>0 && rows[i-1].date>=r.date) ||
       ![r.twenty,r.thirty].every(n=>Number.isFinite(n)&&Math.round(n*1000)/1000===n))
      throw Error("Unusable Japanese date, maturity or prelaunch window");
    if(i<2) continue;
    // Only the calendar date of row i. Both actual yield readings precede it.
    const a=rows[i-2],b=rows[i-1];
    const change=(b.twenty+b.thirty-a.twenty-a.thirty)*50;
    points.push({release:r.date+"T00:30:00.000Z",end:b.date,value:Number((-change).toFixed(2)) || 0});
  }
  return points;
}

export function japanTrainingRows(prices:SessionPrice[],observations:Row[]){
  if(prices.length!==internationalDates.length)throw Error("Prelaunch price coverage changed");
  const points=priorYieldPoints(observations);
  const sample:TrainingRow[]=[];
  let position=-1,short=0,unavailable=0;
  for(const [i,bar] of prices.entries()){
    const clock=extendedResearchSession(internationalDates[i])!;
    if(bar.session!==clock.session || bar.openAt!==clock.openAt || bar.closeAt!==clock.closeAt ||
      bar.closeAt>=boundary || ![bar.open,bar.close].every(n=>Number.isFinite(n)&&n>0))
      throw Error("Wrong TLT control window");
    if(i===0)continue;
    const previous=prices[i-1];
    if(![previous,bar].every(r=>isFullKibotSession(r.openAt,r.closeAt))){short++;continue;}
    const issuedAt=newYorkTimestamp(bar.session.replaceAll("-","")+"T080000")!;
    while(position+1<points.length && points[position+1].release<=issuedAt)position++;
    const observation=points[position];
    if(!observation || Date.parse(issuedAt)-Date.parse(observation.release)>4*86400000){unavailable++;continue;}
    if(observation.end>=bar.session || previous.closeAt>=issuedAt || issuedAt>=bar.openAt)
      throw Error("Late yield or TLT feature");
    sample.push({id:"TLT:"+bar.session,engineVersion:method,issuedAt,labelKnownAt:bar.closeAt,
      up:bar.close>bar.open?1:0,features:[Math.log(previous.close/previous.open),observation.value]});
  }
  return {sample,short,unavailable};
}

export async function screenJapanBonds(root:string,seal:boolean){
  const policy=await readFile(join(root,"docs/JAPAN_BOND_STUDY.md"));
  if(createHash("sha256").update(policy).digest("hex")!==policyHash)
    throw Error("The Japan rate protocol changed");
  const folder=join(root,".consensus/private-japan-long-bonds/v1");
  const path=join(folder,"prelaunch-comparison.json");
  const saved=await readResearchReceipt<unknown>(path);
  if(!saved && !seal)throw Error("Run the fixed historical comparison with --seal before replay");
  const {history}=await verifyPublicationTree(root);
  if(history[0]?.issuedAt!==boundary)throw Error("Unexpected launch boundary");
  const {rows,files}=await loadJapanHistory(root,"2026-11-30",new Date().toISOString());
  if(!isDeepStrictEqual(files.map(f=>f.sha256),native))throw Error("Japanese reference vintage changed");
  const [tlt]=await prelaunchPrices(root,"TLT");
  const observed=rows.filter(r=>r.date<=internationalDates.at(-1)!);
  const {sample,short,unavailable}=japanTrainingRows(tlt.prices,observed);
  const evaluation=measureInternational("TLT",sample);
  const report={method,policyHash,controlHash,boundary,native,prices:tlt.hash,through:internationalDates.at(-1)!,
    observations:observed.length,short,unavailable,evaluation};
  if(saved && !isDeepStrictEqual(saved,report))throw Error("Historical Japanese yields comparison changed");
  if(!saved){
    await durableDirectory(folder,0o700);
    await durableJSON(path,report,true);
  }
  return {status:saved?"reproduced":"sealed",...report,digest:digest(report)};
}
