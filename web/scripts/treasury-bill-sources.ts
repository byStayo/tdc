/** Offline by default. --collect stores missing Treasury releases, never ETF prices. */
import { terms } from "../lib/consensus/weekly-bill-change.ts";
import { createHash } from "node:crypto";
import { readFile, open, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { publicBytes } from "../lib/consensus/public-source.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

const file = fileURLToPath(import.meta.url);
export const web = resolve(file, "../..");
export const method = "retail-bills-v1";
export const folder = join(web, ".consensus/private-research", method);
export const policy = "3f901c9c1463ec2d5ab5edcbb69da7629d254aa2530db31db874bb0858b4a34e";
export const sourceHash = "623b66da78d63439c766894e205b24c2a5af4cf041c54b81060654b5616f5e57";
const endpoint = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/auctions_query";
const fields = [
  "record_date", "cusip", "security_type", "security_term", "auction_date", "issue_date", "maturity_date", "closing_time_comp",
  "original_security_term", "cash_management_bill_cmb", "comp_accepted", "primary_dealer_accepted", "direct_bidder_accepted",
  "indirect_bidder_accepted", "noncomp_accepted", "fima_noncomp_accepted", "treas_retail_accepted", "treas_retail_tenders_accepted",
  "noncomp_tenders_accepted", "soma_accepted", "soma_included", "total_accepted", "offering_amt", "xml_filenm_comp_results"
] as const;
const query = endpoint + "?" + new URLSearchParams({
  fields: fields.join(","), filter: "auction_date:gte:2021-11-01,auction_date:lte:2026-09-30,security_type:eq:Bill",
  sort:"auction_date,cusip", "page[size]":"2000"
});
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
export const digest = (data: unknown) => hash(JSON.stringify(data));
export type Fiscal = Record<typeof fields[number], string>;
export type Delivery = { url:string; body:string; received:string; sha:string };
export { terms } from "../lib/consensus/weekly-bill-change.ts";

export function requireBill(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error("Bill auction: " + reason);
}

function resultName(r: Fiscal) {
  const name = r.xml_filenm_comp_results;
  requireBill(/^R_\d{8}_[1-4]\.xml$/.test(name) && name.slice(2, 10) === r.auction_date.replaceAll("-", ""), "XML identity");
  return name;
}

function original(record: Delivery, source: string) {
  requireBill(record.url === source && record.sha === hash(record.body) &&
    Date.parse(record.received) <= Date.now() && record.received >= "2026-10-01T00:00:00.000Z" &&
    new Date(record.received).toISOString() === record.received, "invalid receipt " + source.split("/").at(-1)?.split("?")[0]);
}

export function weeklySales(doc: Delivery) {
  original(doc, query);
  requireBill(doc.sha === sourceHash, "different release of the Fiscal Data table");
  const { data, meta, links } = JSON.parse(doc.body) as { data:Fiscal[]; meta:Record<string,number>; links:{next:string|null} };
  requireBill(meta.count === 1562 && data.length === meta.count && meta["total-pages"] === 1 && meta["total-count"] === meta.count &&
    links.next === null && data.every(r => fields.every(k => typeof r[k] === "string") && r.security_type === "Bill"),
    "incomplete auction table");
  const rows = data.filter(r => r.cash_management_bill_cmb === "No" && terms.includes(r.security_term));
  requireBill(rows.length === 1318 && new Set(rows.map(resultName)).size === rows.length &&
    new Set(rows.map(r => r.auction_date + "/" + r.security_term)).size === rows.length, "weekly sales");
  return rows;
}

async function downloadTable() {
  const r = await fetch(query, { redirect:"error", credentials:"omit", signal:AbortSignal.timeout(45000),
    headers:{Accept:"application/json","User-Agent":"DailyConsensus/1.0 (+https://thedailyconsensus.com)"} });
  requireBill(r.url === query && r.status === 200 && r.body, "catalogue HTTP");
  const reader = r.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      requireBill((size += value.length) <= 2000000, "catalogue size");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks);
  return { url: query, body: new TextDecoder("utf8", {fatal:true,ignoreBOM:true}).decode(bytes),
    sha: hash(bytes), received: new Date().toISOString() };
}

export function verifySource(r: Fiscal, doc: Delivery) {
  const name = resultName(r);
  original(doc, "https://www.treasurydirect.gov/xml/" + name);
  requireBill(Buffer.byteLength(doc.body) <= 64 * 1024 && !/<!/i.test(doc.body) &&
    /<(?:td:)?AuctionData\b/.test(doc.body) && /<\/(?:td:)?AuctionData>\s*$/.test(doc.body) &&
    doc.body.includes(">" + r.cusip + "<") && doc.body.includes(">" + r.auction_date + "<"), "original XML " + name);
}

async function reports(collect:boolean) {
  requireBill(hash(await readFile(join(web, "docs/TREASURY_RETAIL_BILLS.md"))) === policy, "study definition");
  const manifest = join(folder, "catalogue.json");
  const table = await readResearchReceipt<Delivery>(manifest);
  requireBill(table || collect, "missing Fiscal Data original");
  const doc = table ?? await downloadTable();
  const rows = weeklySales(doc);
  if (!table) await durableJSON(manifest, doc, true);
  const data = [];
  let fetched = 0;
  for (const r of rows) {
    const name = resultName(r);
    const path = join(folder, "xml", name + ".json");
    let saved = await readResearchReceipt<Delivery>(path);
    if (!saved) {
      requireBill(collect, "missing original " + name);
      if (fetched) await pause(1000);
      const url = "https://www.treasurydirect.gov/xml/" + name;
      const { bytes, sha256, retrievedAt } = await publicBytes(url, fetch, 64 * 1024, "application/xml, text/xml");
      saved = { url, body:new TextDecoder("utf8",{fatal:true,ignoreBOM:true}).decode(bytes), received:retrievedAt, sha:sha256 };
      verifySource(r, saved);
      await durableJSON(path, saved, true);
      fetched++;
      if (fetched % 100 === 0) console.error(JSON.stringify({ verified:data.length + 1, fetched, total:rows.length }));
    } else verifySource(r, saved);
    data.push({ row:r, result:saved });
  }
  return data;
}

export const readBills = () => reports(false);

async function main() {
  const args = process.argv.slice(2);
  requireBill(!args.length || args.length === 1 && args[0] === "--collect", "usage [--collect]");
  if (args.length) await durableDirectory(join(folder, "xml"), 0o700);
  const fileName = join(folder, ".collecting");
  const lock = args.length ? await open(fileName, "wx", 0o600) : null;
  try {
    if (lock) await lock.writeFile(JSON.stringify({ pid:process.pid, started:new Date().toISOString() }));
    const data = await reports(!!lock);
    console.log(JSON.stringify({ method, sales:data.length, originals:digest(data.map(({result}) => result.sha)) }));
  } finally {
    if (lock) {
      await lock.close();
      await unlink(fileName);
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === file) await main();
