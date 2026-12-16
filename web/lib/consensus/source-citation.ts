import {targetMethod} from "./analyst-distance.ts";
import {federalReviewURL} from "./federal-transfer-url.ts";
import {IRISH_URL} from "./irish-households.ts";
import {DANISH_URL} from "./danish-households.ts";
import {FOREIGN_DURATION_URL} from "./foreign-duration-point.ts";

// Reviewed public citation hosts, including documentation for unavailable feeds.
// A citation allowlist does not grant collection or redistribution rights.
const HOSTS = new Set([
  "data.ecb.europa.eu", "data.sec.gov", "developer.finra.org", "developers.facebook.com", "docs.x.com", "firstratedata.com",
  "fred.stlouisfed.org", "getmarkethistory.com", "home.treasury.gov", "investor.nvidia.com", "investor.qualcomm.com", "ir.amd.com",
  "predictionmarketspicks.com", "polymarket.com", "publicreporting.cftc.gov", "thedailyconsensus.com", "ticdata.treasury.gov",
  "www.apple.com", "www.bankofcanada.ca", "www.bankofengland.co.uk", "www.bls.gov", "www.boj.or.jp", "www.ecb.europa.eu",
  "www.federalreserve.gov", "www.gdeltproject.org", "www.microsoft.com", "www.optionseducation.org",
  "www.mof.go.jp", "www.newyorkfed.org", "www.oregon.gov", "www.census.gov", "www.bea.gov",
  "www.sec.gov", "www.treasurydirect.gov", "www.ons.gov.uk",
  "data.gov.tw", "etfiq.com", "sentisense.ai", "public.s3.com", "openapi.twse.com.tw", "www.quantisnow.com",
]);

export function validateSourceCitation(value: string): void {
  if(value===targetMethod || federalReviewURL(value)) return;
  if(value==="https://www.janestreet.com/execution-quality-reports/") return;
  if(value==="https://www.worldmoneyroadmap.com/en/data/") return;
  if (/^https:\/\/www\.twse\.com\.tw\/indicesReport\/(?:MI_5MINS_HIST|MFI94U)\?response=open_data&date=20\d\d(?:0[1-9]|1[012])01$/.test(value)) return;
  if (/^https:\/\/ir\.tesla\.com\/press-release\/earnings-consensus-(?:first|second|third)-quarter-2026$/.test(value)) return;
  if(value===IRISH_URL || value===DANISH_URL || value===FOREIGN_DURATION_URL || /^https:\/\/fiscaldata\.treasury\.gov\/static-data\/published-reports\/dts\/DailyTreasuryStatement_20\d{6}\.pdf$/.test(value))return;
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error("Unsafe public source URL"); }
  if (url.protocol !== "https:" || !HOSTS.has(url.hostname) || url.port || url.username || url.password ||
      (url.hostname === "public.s3.com" && url.href !== "https://public.s3.com/rule605/hrtf/") ||
      (url.hostname === "sentisense.ai" && !["https://sentisense.ai/docs/api/analyst-ratings/",
        "https://sentisense.ai/docs/api/options/", "https://sentisense.ai/docs/api/etfs/",
        "https://sentisense.ai/docs/api/documents/", "https://sentisense.ai/docs/api/stocks/",
        "https://sentisense.ai/docs/api/stocks/#get-chart"].includes(url.href)) ||
      (url.hostname === "predictionmarketspicks.com" &&
        !/^https:\/\/predictionmarketspicks\.com\/tools\/(?:inflation-tracker|fed-rate-tracker\/divergence)$/.test(url.href)) ||
      (url.hostname === "data.gov.tw" && !/^https:\/\/data\.gov\.tw\/dataset\/(11387|11555|11596|11680|11761|11856)$/.test(url.href)) ||
      [...url.searchParams.keys()].some(key => /token|api.?key|secret|password|authorization/i.test(key)))
    throw new Error("Unsafe or unreviewed public source URL");
}
