import {join} from "node:path";
import {digest} from "./history.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import type {screenJapanBonds} from "./japan-bond-study.ts";

// Independent Python reconstruction using the original monthly price blocks,
// Tokyo release calendar and both language files. Brier losses matched to 1e-12.
const verified="b646672e79e95eabfc7753281c85850dca666f83c0e67db665256d9c233575ce";
type Test=Awaited<ReturnType<typeof screenJapanBonds>>["evaluation"];
type Summary=Pick<Test,"control"|"international"|"improvement"|"researchPass"|"samples"|"train"|"validation"|"test">;
export async function privateJapanStatus(root:string):Promise<Summary|null|"review">{
  const path=join(root,".consensus/private-japan-long-bonds/v1/prelaunch-comparison.json");
  const saved=await readResearchReceipt<{evaluation:Test}>(path);
  if(!saved)return null;
  if(digest(saved)!==verified)return "review";
  const {control,international,improvement,researchPass,samples,train,validation,test}=saved.evaluation;
  return {control,international,improvement,researchPass,samples,train,validation,test};
}
