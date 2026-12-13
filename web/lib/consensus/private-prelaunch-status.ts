import { join } from "node:path";
import { digest } from "./history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

// Only aggregate results from frozen, independently reproduced comparisons.
// No intraday observations, daily labels, or predictions are exposed.
const cases = [
  { fund:"IWM", label:"Euro funding dispersion", field:"international",
    path:"private-research/funding-dispersion-v1/prelaunch-comparison.json",
    sha:"d1db32082f0e15b2d53750e79d34fa0dc2d21b4e5562458cead740013fc90ca0" },
  { fund:"SPY", label:"S&P 500 option skew", field:"candidate",
    path:"private-market-history/prelaunch-spy-spx-skew-v1/comparison.json",
    sha:"678ae2e62311745f0984c21897f5ea1c1d1adea35f6eb6902e12d4907162cee5" },
] as const;
const monthly = [
  { label:"Hiring alongside job openings", path:"private-jolts-iwm/result.json",
    sha:"12c1262750c46d35a84f117d26557e9143f0131e886174bb8944029faa925635" },
  { label:"Retail money funds alongside deposits", path:"private-h6-retail-iwm/result.json",
    sha:"96fc8e5be6dc43fa8a78169dabd0b5625028e859480d6b5460b60270fe7cb388" },
] as const;
type Monthly = { pairedCandidates:number; train:number; validation:number; test:number;
    control:number; combined:number; passed:boolean; trainingBase:number; coin:number };
type Result = { evaluation: { samples:number; train:number; validation:number; test:number;
    control:number; candidate:number; international:number; researchPass:boolean } };

export async function privatePrelaunchStatus(root:string) {
  const comparisons = cases.map(async c => {
    const {fund, label} = c;
    try {
      const report = await readResearchReceipt<Result>(join(root,".consensus",c.path));
      if (!report) return {fund,label,status:"missing" as const};
      if (digest(report)!==c.sha) throw Error("Changed prelaunch result");
      const {samples,train,validation,test,control,researchPass} = report.evaluation;
      return {fund,label,status:"verified" as const,samples,train,validation,test,control,researchPass,
        candidate:report.evaluation[c.field]};
    } catch {
      return {fund,label,status:"review" as const};
    }
  });
  const additional = monthly.map(async c => {
    const fund = "IWM" as const;
    const { label } = c;
    try {
      const report = await readResearchReceipt<Monthly>(join(root,".consensus",c.path));
      if (!report) return {fund,label,status:"missing" as const};
      if (digest(report)!==c.sha) throw Error("Monthly comparison differs");
      const {pairedCandidates:samples,train,validation,test,control,passed:researchPass,combined:candidate,
        trainingBase,coin} = report;
      return {fund,label,status:"verified" as const,samples,train,validation,test,control,researchPass,candidate,trainingBase,coin};
    } catch {
      return {fund,label,status:"review" as const};
    }
  });
  return Promise.all([...comparisons,...additional]);
}

type ExposureScore={fund:string;train:number;validation:number;test:number;control:number;combined:number;
  trainingBase:number;coin:number;passed:boolean};

export async function privateDeltaStatus(root:string) {
  try {
    const result = await readResearchReceipt<{comparisons:ExposureScore[]}>(
      join(root,".consensus/private-fund-option-delta/v1/comparison.json"));
    if(!result)return null;
    // This exact aggregate also passed the independent Python reconstruction.
    if(digest(result)!=="57082b37fff3b0296b38aeb14f332b733231e4e7a0d71230084c2aea85ffed2d")
      throw Error("Changed five-fund exposure result");
    return result.comparisons.map(({fund,train,validation,test,control,combined,trainingBase,coin,passed})=>
      ({fund,train,validation,test,control,combined,trainingBase,coin,passed}));
  } catch {return "review" as const;}
}
