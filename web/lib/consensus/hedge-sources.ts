import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { publicDate } from "../public-normalization.ts";
import { durableJSON } from "../publication-storage.ts";
import { contractTerms, volatilityContract } from "./cftc-account-pairs.ts";
import { STUDY_CONTRACTS, STUDY_ETFS } from "./cftc-release-clocks.ts";
import { prepareFutures } from "./futures-calendar.ts";
import { verifyFuturesInputs } from "./futures-study.ts";
import { digest } from "./history.ts";
import { originalInstant } from "./public-original-receipt.ts";
import { publicBytes } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";

export const hedgeFolder = ".consensus/private-tff-hedges/v1";
export const hedgeMethod = "prelaunch-leveraged-funds-and-volatility-v1";
const codes: string[] = [...Object.values(STUDY_CONTRACTS), volatilityContract];
const years = [2022, 2023, 2024, 2025, 2026];
const checksum = (body: Buffer) => createHash("sha256").update(body).digest("hex");
type Receipt = { url: string; sha256: string; retrievedAt: string; bytes: string };

function names(year: number) {
  if (!years.includes(year)) throw Error("Unexpected report year");
  const from = year === 2022 ? "2022-09-06" : year + "-01-01";
  const through = year === 2026 ? "2026-10-27" : year + "-12-31";
  const u = new URL("https://publicreporting.cftc.gov/resource/udgc-27he.json");
  u.searchParams.set("$where", "cftc_contract_market_code in (" + codes.map(c => "'" + c + "'").join(",") +
    ") AND report_date_as_yyyy_mm_dd between '" + from + "T00:00:00' and '" + through + "T00:00:00'");
  u.searchParams.set("$select", ["id", "cftc_contract_market_code", "report_date_as_yyyy_mm_dd",
    "market_and_exchange_names", "contract_units", "futonly_or_combined", "open_interest_all",
    "asset_mgr_positions_long", "asset_mgr_positions_short", "lev_money_positions_long", "lev_money_positions_short",
    ":created_at", ":updated_at"].join(","));
  u.searchParams.set("$order", "report_date_as_yyyy_mm_dd,cftc_contract_market_code,futonly_or_combined");
  u.searchParams.set("$limit", "700");
  const base = "https://www.cftc.gov/files/dea/history/";
  return { table: u.href, fut: base + "fut_fin_txt_" + year + ".zip", com: base + "com_fin_txt_" + year + ".zip" };
}

function validateFile(doc: Receipt, url: string, zip: boolean) {
  const bytes = Buffer.from(doc.bytes, "base64");
  if (doc.url !== url || !originalInstant(doc.retrievedAt) || doc.retrievedAt > new Date().toISOString() ||
      doc.retrievedAt < "2026-12-14T02:38:00.000Z" || !bytes.length || bytes.length > 2_000_000 ||
      checksum(bytes) !== doc.sha256 || bytes.toString("base64") !== doc.bytes ||
      (zip && !bytes.subarray(0,4).equals(Buffer.from([80,75,3,4]))))
    throw Error("Invalid private CFTC archive receipt");
  if (!zip) {
    const result = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes));
    if (!Array.isArray(result) || result.length < 120 || result.length >= 700)
      throw Error("Missing or truncated CFTC history");
    return result;
  }
  return [];
}

// One bounded download per official file. A later replay never refreshes a
// revised source in place, even when the public agency has updated its links.
export async function hedgeSources(root: string, capture = false) {
  const rows: Record<string,unknown>[] = [], files: Record<string,string> = {};
  for (const year of years) {
    for (const [kind,url] of Object.entries(names(year))) {
      const name = kind + "-" + year, file = join(root, hedgeFolder, name + ".json");
      const zip = kind !== "table";
      let doc = await readResearchReceipt<Receipt>(file);
      const pending = !doc;
      if (pending && capture) {
        const {bytes,sha256,retrievedAt} = await publicBytes(url,fetch,2_000_000,zip?"application/zip":"application/json");
        doc = {url,sha256,retrievedAt,bytes:bytes.toString("base64")};
      }
      if (!doc) throw Error("Missing CFTC history " + name);
      const data = validateFile(doc,url,zip);
      if (data.some(r => !r?.report_date_as_yyyy_mm_dd?.startsWith(year+"-")))
        throw Error("Mismatched CFTC calendar year");
      rows.push(...data.map(row=>({...row,receivedAt:doc.retrievedAt})));
      files[name] = digest(doc);
      if (pending) await durableJSON(file,doc,true);
    }
  }
  return {files,rows};
}

function count(value: unknown) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,9})$/.test(value)) throw Error("Invalid contract count");
  return Number(value);
}

export function hedgeReading(r: Record<string, unknown>) {
  const code = r.cftc_contract_market_code, kind = r.futonly_or_combined, date = publicDate(r.report_date_as_yyyy_mm_dd);
  const created = r[":created_at"], updated = r[":updated_at"];
  if (typeof code !== "string" || !codes.includes(code) || (kind !== "Combined" && kind !== "FutOnly") ||
      !date || date < "2022-09-06" || date > "2026-10-27" || r.report_date_as_yyyy_mm_dd !== date+"T00:00:00.000" ||
      r.id !== date.slice(2).replaceAll("-","") + code + (kind === "FutOnly" ? "F" : "C") ||
      r.market_and_exchange_names !== contractTerms(code)[0] || r.contract_units !== contractTerms(code)[1] ||
      !originalInstant(created) || !originalInstant(updated) || !originalInstant(r.receivedAt) ||
      newYorkDate(created) < date || created > updated || updated > r.receivedAt)
    throw Error("Historical CFTC identity, units or publication time differ on " + date + " " + code);
  const total = count(r.open_interest_all);
  const [al,as,ll,ls] = [r.asset_mgr_positions_long,r.asset_mgr_positions_short,r.lev_money_positions_long,
    r.lev_money_positions_short].map(count);
  if (!total || Math.max(al,as,ll,ls) > total) throw Error("Positions exceed open interest");
  return { id: date+"/"+code+"/"+kind, total, asset: al-as, leveraged: ll-ls, created, updated };
}
type Reading = ReturnType<typeof hedgeReading>;

export function exposures(index: Map<string, Reading>, date: string, code: string, morning: string) {
  if (!originalInstant(morning)) throw Error("Invalid premarket cutoff");
  function get(contract: string, kind: string) {
    const key = date+"/"+contract+"/"+kind;
    const row = index.get(key);
    if (!row || row.id !== key || row.created >= morning || row.updated >= morning)
      throw Error("Missing or revised CFTC position at original cutoff " + key);
    return row;
  }
  const underlying = get(code,"FutOnly"), options = get(code,"Combined"), vx = get(volatilityContract,"FutOnly");
  if (options.total < underlying.total) throw Error("Combined interest below futures interest");
  return [underlying.asset/underlying.total, underlying.leveraged/underlying.total,
    (options.leveraged-underlying.leveraged)/underlying.total, vx.leveraged/vx.total];
}

export async function prepareHedges(root:string, capture=false) {
  const base = await prepareFutures(root);
  verifyFuturesInputs(base);
  const {files,rows} = await hedgeSources(root,capture);
  const index = new Map<string,Reading>();
  for (const r of rows) {
    const item = hedgeReading(r);
    if (index.has(item.id)) throw Error("Duplicate CFTC position");
    index.set(item.id,item);
  }
  const inputs = base.rows.map(b => {
    const values = STUDY_ETFS.map((fund,i) => {
      const code = STUDY_CONTRACTS[fund];
      const old = exposures(index,b.prior,code,b.at), now = exposures(index,b.report,code,b.at);
      const delta = now.map((value,j)=>value-old[j]);
      if(!isDeepStrictEqual(delta.slice(0,2),b.values[i].slice(0,2)))
        throw Error("Control differs from frozen futures history");
      return delta;
    });
    return {prior:b.prior, report:b.report, day:b.day, at:b.at, values};
  });
  if (inputs.length !== 195 || digest(inputs.map(row=>row.day)) !== base.manifest.dates ||
      STUDY_ETFS.some((_,i)=>[0,1,2,3].some(j=>new Set(inputs.slice(0,117).map(r=>r.values[i][j])).size<2)))
    throw Error("Unmatched calendar or constant historical feature");
  return {manifest:{method:hedgeMethod,control:digest(base.manifest),files,dates:base.manifest.dates,
    inputs:digest(inputs),count:inputs.length},inputs};
}

export type HedgePanel = Awaited<ReturnType<typeof prepareHedges>>;
