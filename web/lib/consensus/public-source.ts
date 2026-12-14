import { federalTransferURL } from "./federal-transfer-url.ts";
import { publicDate } from "../public-normalization.ts";
import { combinedReportUrl } from "./option-report-url.ts";
import { originalReportUrl } from "./cftc-release-clocks.ts";
import {irishSourceURL} from "./irish-households.ts";
import {danishSourceURL} from "./danish-households.ts";
import {savingsAPI} from "./treasury-savings-point.ts";
import { createHash } from "node:crypto";
import { sourceChunk, sourceResponse } from "./source-failure.ts";

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const HOSTS = new Set([
  "www.frtib.gov",
  "www.centralbank.ie",
  "api.statbank.dk",
  "fred.stlouisfed.org",
  "publicreporting.cftc.gov",
  "www.cftc.gov",
  "www.ecb.europa.eu",
  "data-api.ecb.europa.eu",
  "www.federalreserve.gov",
  "www.newyorkfed.org",
  "markets.newyorkfed.org",
  "home.treasury.gov",
  "api.fiscaldata.treasury.gov",
  "fiscaldata.treasury.gov",
  "www.mof.go.jp",
  "www.census.gov",
  "www.bea.gov",
  "www.oregon.gov",
  "www.boj.or.jp",
  "www.bankofengland.co.uk",
  "www.bankofcanada.ca",
  "www.bls.gov",
  "www.ons.gov.uk",
  "data.sec.gov",
  "www.sec.gov",
  "ticdata.treasury.gov",
  "www.treasurydirect.gov",
  "www.optionseducation.org",
  "openapi.twse.com.tw",
  "www.twse.com.tw",
  "www.quantisnow.com",
  "etfiq.com",
  "www.dolthub.com",
]);

function savingsRequest(url:URL) {
  const match=/^record_date:gte:(20\d\d-\d\d-\d\d),record_date:lte:(20\d\d-\d\d-\d\d),/.exec(url.searchParams.get("filter")??"");
  return !!match && url.href===savingsAPI(match[1],match[2]);
}
function cftcPrint(input:string) {
  if (/^https:\/\/www\.cftc\.gov\/files\/dea\/history\/(?:com|fut)_fin_txt_202[2-6]\.zip$/.test(input)) return true;
  const m=/\/(20\d{2})\/(?:futures\/financial_lf|options\/financial_lof)(\d{2})(\d{2})\d{2}\.htm$/.exec(input);
  if(!m)return false;
  const day=m[1]+"-"+m[2]+"-"+m[3];
  return publicDate(day)===day&&(input===originalReportUrl(day)||input===combinedReportUrl(day));
}
export function safeURL(input: string): string {
  const url = new URL(input);
  if (
    url.protocol !== "https:" ||
    !HOSTS.has(url.hostname) ||
    (url.hostname === "www.cftc.gov" && !cftcPrint(input)) ||
    (url.hostname === "www.frtib.gov" && !federalTransferURL(input)) ||
    (url.hostname === "www.centralbank.ie" && !irishSourceURL(input)) ||
    (url.hostname === "api.statbank.dk" && !danishSourceURL(input)) ||
    (url.hostname === "api.fiscaldata.treasury.gov" && !savingsRequest(url) && (!/^\/services\/api\/fiscal_service\/v1\/accounting\/od\/buybacks_(operations|security_details)$/.test(url.pathname) ||
      url.hash || !url.search || url.search.length>360 || [...url.searchParams.keys()].some(k=>!["filter","sort","page[size]"].includes(k)))) ||
    (url.hostname === "fiscaldata.treasury.gov" &&
      !/^https:\/\/fiscaldata\.treasury\.gov\/static-data\/published-reports\/dts\/DailyTreasuryStatement_20\d{6}\.pdf$/.test(url.href) &&
      !/^https:\/\/fiscaldata\.treasury\.gov\/static-data\/published-reports\/buybacks\/(?:announcement\/BBA|result\/BBR)_\d{14}\.xml$/.test(url.href)) ||
    (url.hostname === "www.twse.com.tw" && !/^https:\/\/www\.twse\.com\.tw\/(?:indicesReport\/(?:MFI94U|MI_5MINS_HIST)\?response=open_data&date=\d{6}01|exchangeReport\/MI_INDEX\?(?:response=open_data&date=\d{8}|date=\d{8}&type=IND&response=json)|holidaySchedule\/holidaySchedule\?response=open_data&date=\d{4}0101)$/.test(url.href)) ||
    url.username ||
    url.password ||
    url.port ||
    /(?:token|api_key|secret|password)/i.test(url.search)
  )
    throw new Error("Source URL outside public allowlist");
  return url.href;
}
export async function publicBytes(
  url: string,
  fetcher: Fetcher = fetch,
  maxBytes = 2_000_000,
  accept = "application/json,text/csv,application/xml,text/xml,text/html",
): Promise<{ bytes: Buffer; sha256: string; retrievedAt: string }> {
  safeURL(url);
  const response = await sourceResponse(fetcher, url, {
    redirect: "error",
    // The publication worker also parses documents while responses stream.
    // Allow slow streams to drain, keeping the byte limit and a hard deadline.
    signal: AbortSignal.timeout(75_000),
    headers: {
      "User-Agent":
        "The Daily Consensus public research https://thedailyconsensus.com",
      Accept: accept,
    },
  });
  const reader = response.body!.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await sourceChunk(reader);
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) throw new Error(`Source exceeds ${maxBytes / 1_000_000} MB limit`);
      chunks.push(chunk.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  const bytes = Buffer.concat(chunks);
  return {
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    retrievedAt: new Date().toISOString(),
  };
}
export async function publicText(
  url: string,
  fetcher: Fetcher = fetch,
): Promise<{ text: string; sha256: string; retrievedAt: string }> {
  const { bytes, sha256, retrievedAt } = await publicBytes(url, fetcher);
  return { text: bytes.toString("utf8"), sha256, retrievedAt };
}
