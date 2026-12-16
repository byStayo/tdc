import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import type {SessionPrice} from "./evaluation.ts";
import {extendedResearchSession} from "./extended-research-calendar.ts";
import {fundingClock,fundingDates,fundingTuples,fundingFeatureHash,type FundingTuple} from "./funding-dispersion.ts";
import {readFundingSources,dispersionFolder} from "./funding-dispersion-source.ts";
import {digest,verifyPublicationTree} from "./history.ts";
import {trainCandidate,type TrainingRow} from "./learning.ts";
import {boundary,controlHash,prelaunchPrices} from "./prelaunch-domestic-prices.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

const policyHash="f304a3438c849e8d822a3da7515272f1623f1ef94ae28779c292342ac17cd648";
const method="prelaunch-iwm-funding-dispersion-v1";

export function fundingStudyRows(prices:SessionPrice[],pairs:FundingTuple[]):TrainingRow[] {
  if(prices.length!==fundingDates.length || digest(pairs)!==fundingFeatureHash)
    throw Error("Different funding study calendar or features");
  const bars=new Map(prices.map((bar,i)=>{
    const c=extendedResearchSession(fundingDates[i])!;
    if(bar.session!==c.session || bar.openAt!==c.openAt || bar.closeAt!==c.closeAt || bar.closeAt>=boundary ||
       ![bar.open,bar.close].every(n=>Number.isFinite(n) && n>0)) throw Error("Wrong IWM control window");
    return [bar.session,bar] as const;
  }));
  return pairs.map(([target,prior,effective,control,feature])=>{
    const bar=bars.get(target)!;
    return {id:"IWM:"+target,engineVersion:method,issuedAt:fundingClock(target,prior,effective),
      labelKnownAt:bar.closeAt,up:bar.close>bar.open?1:0,features:[control,feature]};
  });
}

function compare(rows:TrainingRow[]) {
  const reference=trainCandidate(rows.map(r=>({...r,features:r.features.slice(0,1)})),boundary);
  const added=trainCandidate(rows,boundary);
  if(reference.status!=="evaluated" || added.status!=="evaluated" ||
    !isDeepStrictEqual(reference.split,added.split) || added.baseRateBrier!==reference.baseRateBrier ||
    !isDeepStrictEqual([added.split.train,added.split.validation,added.split.test],[681,227,227]))
    throw Error("Ineligible IWM split or unpaired funding baseline");
  const positive=added.model.weights[1]>0;
  return {samples:added.samples,...added.split,control:reference.candidateBrier,
    international:added.candidateBrier,baseRate:added.baseRateBrier,coin:added.coinBrier,
    positive,improvement:reference.candidateBrier-added.candidateBrier,
    researchPass:positive && added.promoted && added.candidateBrier<reference.candidateBrier-0.01,
    referenceHash:reference.datasetHash,featureHash:added.datasetHash};
}

export async function fundingStudy(root:string,action:"capture"|"seal"|"replay"){
  const policy=await readFile(join(root,"docs/IWM_FUNDING_STUDY.md"));
  if(createHash("sha256").update(policy).digest("hex")!==policyHash) throw Error("Funding study protocol changed");
  const {estr,effr}=await readFundingSources(root,action==="capture");
  const {dates,...inputs}=fundingTuples(estr.raw,effr.raw);
  const sources={method,policyHash,controlHash,boundary,originals:[estr.sha256,effr.sha256],inputs};
  if(action==="capture") return {status:"inputs_verified",...sources,count:dates.length};
  const folder=join(root,dispersionFolder);
  const path=join(folder,"prelaunch-comparison.json");
  const saved=await readResearchReceipt<unknown>(path);
  if(!saved && action==="replay") throw Error("No original IWM funding comparison");
  const {history}=await verifyPublicationTree(root);
  if(history[0]?.issuedAt!==boundary) throw Error("Unexpected launch boundary");
  const [iwm]=await prelaunchPrices(root,"IWM");
  const evaluation=compare(fundingStudyRows(iwm.prices,dates));
  const report={...sources,prices:iwm.hash,evaluation};
  if(saved && !isDeepStrictEqual(saved,report)) throw Error("Historical funding comparison no longer reproduces");
  if(!saved){
    await durableDirectory(folder,0o700);
    await durableJSON(path,report,true);
  }
  return {status:saved?"reproduced":"sealed",...report,digest:digest(report)};
}
