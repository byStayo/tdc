import { join } from "node:path";
import { EQUITY_FUNDS, newsWindow } from "./etf-evidence.ts";
import { articleVotes, newsBreadth, type EtfDocument } from "./etf-evidence-reader.ts";
import { collectEtfEvidence } from "./etf-evidence-source.ts";
import { RANGE_FUNDS } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

// The analyst study pins the original reader and collector byte for byte.
// Diagnose incomplete reports separately. Never fetch or rescore a story here.
export async function prepareEtfEvidence(root:string,options:Parameters<typeof collectEtfEvidence>[1]) {
  const report=await collectEtfEvidence(root,options);
  if (report.status==="complete" || report.status==="interrupted") return report;
  if (report.invalid) return {...report,status:"source_review"};
  const at=options.clock?.() ?? new Date().toISOString();
  let days:string[];
  try { days=newsWindow(at); } catch { return {...report,status:"calendar"}; }
  const complete=1+EQUITY_FUNDS.length+RANGE_FUNDS.length*days.length;
  if (report.checked!==complete) return report;
  const dir=join(root,".consensus/private-sentisense/etf-evidence-v1");
  try {
    const gaps=[];
    for (const fund of RANGE_FUNDS) {
      const pages=await Promise.all(days.map(async date=>{
        const receipt=await readResearchReceipt<EtfDocument>(join(dir,"news-"+date+"-"+fund+".json"));
        if(!receipt) throw Error("Missing dated news page");
        return articleVotes(fund,date,receipt,at);
      }));
      if (newsBreadth(pages)) continue;
      // newsBreadth has already rejected contradictory duplicates.
      const unique=[...new Map(pages.flat().map(v=>[v.address,v])).values()];
      gaps.push({fund,stories:unique.length,sites:new Set(unique.map(v=>v.site)).size,
        dates:new Set(unique.map(v=>v.day)).size,latest:pages.at(-1)!.length>0});
    }
    if (report.analysts===EQUITY_FUNDS.length && gaps.length && report.news+gaps.length===RANGE_FUNDS.length)
      return {...report,status:"sparse_news",gaps};
  } catch { /* Only verified aggregate coverage can describe a shortfall. */ }
  return {...report,status:"source_review"};
}
