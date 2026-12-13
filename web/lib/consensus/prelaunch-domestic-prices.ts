import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { extendedResearchSessions } from "./extended-research-calendar.ts";
import { digest } from "./history.ts";
import { collectResearchPrices, readResearchReceipt } from "./research-price-capture.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";

const domesticDates=Object.freeze(extendedResearchSessions("2022-01-03","2026-11-02"));
export const controlHash = "23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c";
const original = "prelaunch-technical-momentum-volatility-v1";
export const boundary = "2026-11-03T06:28:30.460Z";
type PriceIndex = {method: string; before: string; cohorts: {instrument: RangeFund; raw: string[]; splitOnly: string[]}[]};

export async function prelaunchPrices(root: string, only?:RangeFund) {
  if(only!==undefined && !RANGE_FUNDS.includes(only))throw Error("Unexpected prelaunch instrument");
  const directory = join(root,".consensus/private-technical-momentum");
  const index = await readResearchReceipt<PriceIndex>(join(directory,original + ".json"));
  if (!index || digest(index) !== controlHash || index.before !== boundary || index.method !== original)
    throw Error("The retained prelaunch control study differs from the registered original");
  const result = [];
  for (const [i,fund] of RANGE_FUNDS.entries()) {
    if (only && only!==fund) continue;
    const expected = index.cohorts[i];
    const raw = await collectResearchPrices(directory,fund,[...domesticDates],{cachedOnly:true});
    const split = await collectResearchPrices(directory,fund,[...domesticDates],{cachedOnly:true,splitAdjusted:true});
    const prices = raw.flatMap(r => r.sessions);
    if (expected.instrument !== fund || !isDeepStrictEqual(raw.map(r=>r.sha256),expected.raw) ||
        !isDeepStrictEqual(split.map(r=>r.sha256),expected.splitOnly) ||
        !isDeepStrictEqual(prices,split.flatMap(r=>r.sessions)))
      throw Error("Different raw or split-only controls for " + fund);
    result.push({fund, prices, hash:digest(prices)});
  }
  return result;
}
