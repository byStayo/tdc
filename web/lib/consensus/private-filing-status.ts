import {join} from "node:path";
import {digest} from "./history.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import type {scoreFilingRows} from "./sec-filing-study.ts";

// Bound to the independently recalculated loss table and original session hashes.
const verified="f47b0830e09f4da2fc22ec3c575935fb17a88f5e5797b1afc9ac6884e254da0a";
type Comparison=ReturnType<typeof scoreFilingRows>;
type Table=Pick<Comparison,"fund"|"control"|"currentReports"|"improvement"|"researchPass">[];
export async function privateFilingStatus(root:string):Promise<Table | null | "review"> {
  const file=join(root,".consensus/private-research/prelaunch-sec-current-reports-v1/comparison.json");
  const report=await readResearchReceipt<{comparisons:Comparison[]}>(file);
  if (!report) return null;
  if (digest(report)!==verified) return "review";
  return report.comparisons.map(({fund,control,currentReports,improvement,researchPass})=>
    ({fund,control,currentReports,improvement,researchPass}));
}
