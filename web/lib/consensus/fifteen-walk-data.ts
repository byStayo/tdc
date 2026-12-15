import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { prepareFifteen, allChannels } from "../../scripts/fifteen-calendar.ts";
import { sha } from "./confluence-inputs.ts";
import { digest } from "./history.ts";
import { validateJoin } from "./fifteen-study.ts";
import { joinedRows } from "./confluence-study.ts";
import { prelaunchPrices } from "./prelaunch-domestic-prices.ts";
import { fifteenHome } from "./fifteen-history.ts";
import { optionsInterest, type Interest } from "./fifteen-interest.ts";
import { validateWalk } from "./fifteen-walk.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

export const walkPath=".consensus/private-research/fifteen-walk-v1";
export const walkProtocol={
  method:"prelaunch-fifteen-walk-v1",
  definition:"1f622e234104fca57a496b057f62c813c34eaa792a43e6f6b94b166b6a55f5ca",
  panel:"d444f2e9ac194a7f36007ff220ebff1cacf554b199b57dbaf997fe45182725f9",
  interest:"b793b81cd476d9c8b8bc30cfae30915ab335e4b9e15b9dbf3fe5f278c579ec51",
  calendar:"544a6aded7053509d1a38c2fc2cfbb5fa26e1b586bf72bc348dd4d7067745850",
};

export async function walkGroup(root:string) {
  if(sha(await readFile(join(root,"docs/FIFTEEN_WALK_FORWARD.md")))!==walkProtocol.definition)
    throw Error("Changed walk-forward protocol");
  const original=join(root,fifteenHome);
  const evidence=await prepareFifteen(root);
  const interest=await readResearchReceipt<Interest>(join(original,"interest.json"));
  if(!interest || digest(interest)!==walkProtocol.interest ||
      !isDeepStrictEqual(await readResearchReceipt(join(original,"inputs.json")),evidence.panel) ||
      digest(evidence.panel)!==walkProtocol.panel || evidence.panel.manifest.dates!==walkProtocol.calendar)
    throw Error("Historical study inputs changed");
  validateJoin(evidence);
  if(!isDeepStrictEqual(interest,await optionsInterest(root,evidence))) throw Error("Changed open interest");
  const sources=await prelaunchPrices(root);
  const group=sources.map((series,i)=>{
    const {fund}=series,ties:string[]=[];
    const {rows}=joinedRows(evidence.prepared,series,i);
    const data=evidence.panel.rows.map((r,k)=>{
      const row=rows[r.index],price=series.prices[evidence.prepared.rows[r.index].i];
      const revision=interest.rows[k];
      if (row.id!==fund+":"+r.day || row.issuedAt!==r.at || price.session!==r.day || revision.day!==r.day ||
          row.labelKnownAt!==price.closeAt || row.up!==Number(price.close>price.open))
        throw Error("Misaligned historical outcome");
      if(price.open===price.close)ties.push(r.day);
      const features=[...row.features,r.premarket[i].value,r.analysts.value,r.social[i]];
      features[allChannels.indexOf("options")]=revision.values[i];
      return {...row,features,engineVersion:interest.method};
    });
    return {fund,data,ties};
  });
  validateWalk(group);
  const identity={...walkProtocol,series:sources.map(s=>({fund:s.fund,sha:s.hash})),joined:digest(group)};
  // Digest from the comparison's original source join before scoring any folds.
  if(identity.joined!=="e91bef2d7ef4947c78498f3a2c15adaf5e2c6909a0a2a317d8ed5ddcfcd57495")
    throw Error("Reconstructed observations differ from the checked historical records");
  return {identity,group};
}
