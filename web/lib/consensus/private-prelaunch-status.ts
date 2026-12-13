import { join } from "node:path";
import { digest } from "./history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

// Both immutable reports were independently reconstructed from the native
// receipts with scripts/verify-funding-and-skew.py. No predictions are exposed.
const cases = [
  { fund:"IWM", label:"Euro funding dispersion", field:"international",
    path:"private-research/funding-dispersion-v1/prelaunch-comparison.json",
    sha:"d1db32082f0e15b2d53750e79d34fa0dc2d21b4e5562458cead740013fc90ca0" },
  { fund:"SPY", label:"S&P 500 option skew", field:"candidate",
    path:"private-market-history/prelaunch-spy-spx-skew-v1/comparison.json",
    sha:"678ae2e62311745f0984c21897f5ea1c1d1adea35f6eb6902e12d4907162cee5" },
] as const;
type Result = { evaluation: { samples:number; train:number; validation:number; test:number;
    control:number; candidate:number; international:number; researchPass:boolean } };

export async function privatePrelaunchStatus(root:string) {
  return Promise.all(cases.map(async c => {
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
  }));
}
