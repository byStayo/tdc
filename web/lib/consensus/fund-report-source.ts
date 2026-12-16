import {execFile} from "node:child_process";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual,promisify} from "node:util";
import {eligibleFundReports,isFundReport,validateFundReports} from "./fund-reports.ts";
import {FUND_REPORT_FACTS} from "./fund-report-review.ts";
import type {Signal} from "./types.ts";

const script=fileURLToPath(new URL("../../scripts/verify-fund-reports.py",import.meta.url));
export async function loadFundReports(root:string,cutoff:string) {
  const candidates=eligibleFundReports(cutoff);
  if(!candidates.length)return [];
  const {stdout}=await promisify(execFile)("python3",["-B",script,"--root",root,"--cutoff",cutoff],
    // Local replay only, including the full compressed and uncompressed
    // statement checks. No additional requests or later observations.
    {timeout:240_000,maxBuffer:16_384,encoding:"utf8"});
  const replay=JSON.parse(stdout);
  const accepted=candidates.filter(s=>{
    const fund=s.instruments[0] as keyof typeof FUND_REPORT_FACTS;
    return isDeepStrictEqual(replay[fund],FUND_REPORT_FACTS[fund]);
  });
  validateFundReports(accepted,cutoff);
  return accepted;
}

export async function verifyFundReportOriginals(root:string,signals:Signal[],cutoff:string) {
  validateFundReports(signals,cutoff);
  const rows=signals.filter(isFundReport);
  if(!rows.length)return;
  const originals=await loadFundReports(root,cutoff);
  if(rows.some(s=>!originals.some(other=>isDeepStrictEqual(s,other))))
    throw Error("Fund reports require matching original SEC documents");
}
