import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { EURO_PE_ID, euroEquitySignal, validateEuroEquity, type EquityQuarter } from "./ecb-private-equity.ts";
import { policyCsv } from "./policy.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";
import { publicBytes, type Fetcher } from "./public-source.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readWithOneReconnect } from "./source-failure.ts";

const endpoint = "https://data-api.ecb.europa.eu/service/data/IVF/Q.U2.N.TP.A51+L30.A.0+2+3+4.US+Z5.0000.Z01.E?lastNObservations=4&format=";
const limit = 256000;
const now = () => new Date().toISOString();
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
type Format = "csvdata" | "jsondata";
type Document = { url: string; retrievedAt: string; modified: string; sha256: string; text: string };
type Receipt = { schema: 1; csv: Document; sdmx: Document };

async function download(format: Format, fetcher: Fetcher): Promise<Document> {
  const url = endpoint + format;
  let received: { valid: boolean; modified: string } | undefined;
  // A large SDMX query can take over 30 seconds even for four quarters.
  const capture: Fetcher = async (input, options) => {
    const response = await fetcher(input, { ...options, signal: AbortSignal.timeout(55000) });
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    const matches = format === "csvdata" ? mime === "text/csv" : ["application/json", "application/vnd.sdmx.data+json"].includes(mime ?? "");
    received = {
      valid: response.status === 200 && !response.redirected && (!response.url || response.url === url) && matches,
      modified: response.headers.get("last-modified") ?? ""
    };
    return response;
  };
  const { bytes, sha256, retrievedAt } = await readWithOneReconnect(path => publicBytes(path, capture, limit), url);
  if (!received?.valid || !Number.isFinite(Date.parse(received.modified)) || new Date(received.modified).toUTCString() !== received.modified)
    throw Error("Unexpected ECB delivery or missing revision date");
  const modified = new Date(received.modified).toISOString();
  const text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
  if (hash(text) !== sha256 || !rangeInstant(modified) || modified > retrievedAt) throw Error("Unverified ECB source bytes or revision");
  return { url, retrievedAt, modified, sha256, text };
}

export async function captureEcbEquity(fetcher: Fetcher = fetch): Promise<Receipt> {
  const csv = await download("csvdata", fetcher);
  const sdmx = await download("jsondata", fetcher);
  return { schema: 1, csv, sdmx };
}

const seriesTitle = "Investment fund shares/units issued by Private equity funds, ";
const parts = [
  { key: "L30.A.0.Z5", title: seriesTitle + "net issues", collection: "E" },
  { key: "L30.A.2.Z5", title: seriesTitle + "gross issues", collection: "S" },
  { key: "L30.A.3.Z5", title: seriesTitle + "redemptions", collection: "S" },
  { key: "A51.A.4.US", title: "Quoted shares excluding investment fund and MMF shares/units held by Private equity funds vis-a-vis US, transactions", collection: "E" },
  // Financial transactions and net issues have different data type codes and can differ substantially.
  { key: "L30.A.4.Z5", title: seriesTitle + "transactions", collection: "E" },
].map(p => ({ ...p, key: "IVF.Q.U2.N.TP." + p.key + ".0000.Z01.E" }));
const dimensions = "FREQ,REF_AREA,ADJUSTMENT,IVF_REP_SECTOR,IVF_ITEM,MATURITY_ORIG,DATA_TYPE,COUNT_AREA,BS_COUNT_SECTOR,CURRENCY_TRANS,BS_SUFFIX";
const fields = "OBS_STATUS,OBS_CONF,OBS_PRE_BREAK,OBS_COM";
const attributes = "TIME_FORMAT,COLLECTION,COMPILING_ORG,DISS_ORG,DOM_SER_IDS,PUBL_MU,PUBL_PUBLIC,UNIT_INDEX_BASE,UNIT_PRICE_BASE,AGG_EQUN,COMPILATION,COVERAGE,DECIMALS,SOURCE_AGENCY,SOURCE_DETAIL,TITLE,TITLE_COMPL,UNIT,UNIT_MULT";
const header = ["KEY", dimensions, "TIME_PERIOD", "OBS_VALUE", fields, attributes].join(",");
type Column = { id: string; values: { id?: string; name: string; start?: string; end?: string }[] };
type Indices = (number | null)[];
type Series = { attributes: Indices; observations: Record<string, [number, ...Indices]> };
type Cell = { number: number; provisional: boolean };

function values(columns: Column[], indices: Indices) {
  if (!Array.isArray(indices) || columns.length !== indices.length) throw Error("Unexpected ECB column count");
  return columns.map((col, i) => {
    const n = indices[i];
    if (n === null) return "";
    if (!Number.isSafeInteger(n) || !Array.isArray(col.values) || !col.values[n]) throw Error("Invalid ECB code");
    const v = col.values[n];
    const result = v.id ?? v.name;
    if (typeof result !== "string" || !result) throw Error("Invalid ECB code value");
    return result;
  });
}
function quarter(quarterId: string) {
  const match = /^(20\d\d)-Q([1-4])$/.exec(quarterId);
  if (!match) throw Error("Invalid ECB quarter");
  const start = new Date(Date.UTC(+match[1], (+match[2] - 1) * 3, 1));
  const end = new Date(Date.UTC(+match[1], +match[2] * 3, 1) - 1);
  return { id: quarterId, name: quarterId, start: start.toISOString().replace("Z", "+00:00"), end: end.toISOString().replace("Z", "+00:00") };
}

function parsePair({ csv, sdmx }: Receipt): EquityQuarter[] {
  const [names, ...lines] = policyCsv(csv.text);
  if (!isDeepStrictEqual(names, header.split(",")) || lines.length !== 4 * parts.length) throw Error("Unexpected ECB CSV");
  const cells = new Map<string, string[]>();
  for (const line of lines) {
    const key = line[0] + "/" + line[12];
    if (line.length !== names.length || cells.has(key)) throw Error("Duplicate or incomplete ECB observation");
    cells.set(key, line);
  }
  const { header: meta, dataSets, structure } = JSON.parse(sdmx.text);
  const { series } = dataSets[0];
  const columns = structure.dimensions, attrs = structure.attributes;
  const prepared = Date.parse(meta.prepared);
  if (meta.sender.id !== "ECB" || meta.test !== false || dataSets.length !== 1 || dataSets[0].action !== "Replace" ||
    meta.prepared !== dataSets[0].validFrom || !Number.isFinite(prepared) ||
    prepared < Date.parse(sdmx.modified) || prepared > Date.parse(sdmx.retrievedAt) ||
    structure.name !== "Investment Funds Balance Sheet Statistics" || Object.keys(series).length !== parts.length ||
    columns.series.map((c: Column) => c.id).join() !== dimensions || columns.observation.length !== 1 ||
    columns.observation[0].id !== "TIME_PERIOD" || attrs.series.map((c: Column) => c.id).join() !== attributes ||
    attrs.observation.map((c: Column) => c.id).join() !== fields)
    throw Error("Unexpected ECB structure or reference time");
  const dates = columns.observation[0].values as Column["values"];
  if (dates.length !== 4 || dates.some(d => !d.id || !isDeepStrictEqual(d, quarter(d.id))))
    throw Error("Invalid ECB observation times");
  const matrix = dates.map(() => new Map<string, Cell>());
  for (const [index, entry] of Object.entries(series as Record<string, Series>)) {
    if (!/^\d(?::\d){10}$/.test(index)) throw Error("Invalid ECB series index");
    const dims = values(columns.series, index.split(":").map(Number));
    const key = ["IVF", ...dims].join(".");
    const part = parts.find(p => p.key === key);
    const tags = values(attrs.series, entry.attributes);
    if (!part || !isDeepStrictEqual(Object.keys(entry.observations), ["0", "1", "2", "3"]) ||
      tags[0] !== "P3M" || tags[1] !== part.collection || tags[12] !== "0" ||
      tags[15] !== part.title || !tags[16].includes("Investment funds o/w Private equity funds") ||
      tags[17] !== "EUR" || tags[18] !== "6")
      throw Error("Unexpected ECB sector, units or measure");
    for (const [i, d] of dates.entries()) {
      const [amount, ...indices] = entry.observations[i];
      const details = values(attrs.observation, indices);
      const id = key + "/" + d.id;
      const row = cells.get(id);
      if (!row || !Number.isFinite(amount) || Math.abs(amount) >= 10000000 ||
        !["P", "A"].includes(details[0]) || details[1] !== "F" || details[2] || details[3] ||
        !/^-?\d+(?:\.\d+)?$/.test(row[13]) || Number(row[13]) !== amount ||
        !isDeepStrictEqual(row, [key, ...dims, d.id, row[13], ...details, ...tags]))
        throw Error("ECB formats disagree or an observation was withheld");
      cells.delete(id);
      matrix[i].set(key, { number: amount, provisional: details[0] === "P" });
    }
  }
  if (cells.size) throw Error("Unmatched ECB observations");
  return matrix.map((group, i) => {
    const rows = parts.map(part => group.get(part.key)!);
    const [net, issues, redemptions, us] = rows.map(item => item.number);
    if (issues < 0 || redemptions < 0 || Math.abs(issues - redemptions - net) > 1e-6)
      throw Error("Gross issues less redemptions differ from net issues");
    const round = (x: number) => Math.round(x) || 0;
    return {
      date: dates[i].end!.slice(0, 10), issues: round(issues), redemptions: round(redemptions),
      net: round(net), us: round(us), provisional: rows.slice(0, 4).some(item => item.provisional)
    };
  });
}

const folder = "private-ecb-equity";
const filename = (at: string) => at.replace(/[:.]/g, "-") + ".json";
const pattern = /^20\d\d-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/;
type Saved = { value: Receipt; sha256: string };
function validatePair(r: Receipt, cutoff: string) {
  if (r.schema !== 1 || !rangeInstant(cutoff)) throw Error("Invalid ECB receipt or cutoff");
  for (const [which, format] of [[r.csv, "csvdata"], [r.sdmx, "jsondata"]] as const) {
    if (which.url !== endpoint + format || !rangeInstant(which.modified) || !rangeInstant(which.retrievedAt) ||
      which.modified > which.retrievedAt || which.retrievedAt > cutoff || typeof which.text !== "string" ||
      !which.text || Buffer.byteLength(which.text) > limit || hash(which.text) !== which.sha256)
      throw Error("ECB source changed or arrived too late");
  }
  if (r.csv.modified !== r.sdmx.modified || r.csv.retrievedAt > r.sdmx.retrievedAt ||
    Date.parse(r.sdmx.retrievedAt) - Date.parse(r.csv.retrievedAt) > 180000)
    throw Error("ECB revision changed during collection");
  return parsePair(r);
}

export function replayEuroEquity(r: Receipt, cutoff: string) {
  const rows = validatePair(r, cutoff);
  return euroEquitySignal(rows, { vintageAt: r.csv.modified, retrievedAt: r.sdmx.retrievedAt, sha256: hash(JSON.stringify(r)) }, cutoff);
}

async function directory(root: string, create = false) {
  const base = join(root, ".consensus"), dir = join(base, folder);
  for (const path of [base, dir]) {
    if (create) await durableDirectory(path, 0o700);
    const entry = await lstat(path);
    if (!entry.isDirectory() || (path === dir && (entry.mode & 0o077) !== 0)) throw Error("Expected a private ECB directory");
  }
  return dir;
}

async function latest(dir: string, cutoff: string) {
  if (!rangeInstant(cutoff)) throw Error("Invalid ECB check time");
  const files = (await readdir(dir)).filter(f => pattern.test(f) && f <= filename(cutoff)).sort();
  const name = files.at(-1);
  if (!name) return null;
  const receipt = await readResearchReceipt<Saved>(join(dir, name));
  if (!receipt || name !== filename(receipt.value.sdmx.retrievedAt) || hash(JSON.stringify(receipt.value)) !== receipt.sha256)
    throw Error("Invalid saved ECB private equity receipt");
  return receipt.value;
}

export async function collectEuroEquity(root: string, fetcher: Fetcher = fetch) {
  const dir = await directory(root, true);
  const start = now(), prior = await latest(dir, start);
  if (prior && newYorkDate(prior.sdmx.retrievedAt) === newYorkDate(start)) return replayEuroEquity(prior, start);
  return preserveEuroEquity(root, await captureEcbEquity(fetcher));
}

export async function preserveEuroEquity(root: string, value: Receipt) {
  const dir = await directory(root, true), start = now();
  const prior = await latest(dir, start);
  if (prior && prior.sdmx.retrievedAt >= value.sdmx.retrievedAt) throw Error("Duplicate or earlier ECB delivery");
  const signal = replayEuroEquity(value, start);
  if (prior) {
    const old = validatePair(prior, start);
    if (value.csv.modified < prior.csv.modified || signal.source.observedAt! < old.at(-1)!.date)
      throw Error("ECB investment fund release regressed");
    if (prior.csv.modified === value.csv.modified && prior.csv.sha256 !== value.csv.sha256)
      throw Error("ECB investment fund release changed without a revision");
  }
  await durableJSON(join(dir, filename(value.sdmx.retrievedAt)), { value, sha256: signal.source.sha256 }, true);
  return signal;
}

export async function loadEuroEquity(root: string, cutoff: string) {
  let dir: string;
  try { dir = await directory(root); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
  const pair = await latest(dir, cutoff);
  if (!pair || newYorkDate(pair.sdmx.retrievedAt) !== newYorkDate(cutoff)) return null;
  return replayEuroEquity(pair, cutoff);
}

export async function verifyEuroEquity(root: string, signals: Signal[], cutoff: string) {
  validateEuroEquity(signals, cutoff);
  const signal = signals.find(s => s.id === EURO_PE_ID);
  if (signal && !isDeepStrictEqual(signal, await loadEuroEquity(root, cutoff)))
    throw Error("ECB fund transactions differ from the original tables");
}
