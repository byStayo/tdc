import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { FOREIGN_DURATION_ID, foreignDurationSignal, foreignDurationWindow, validateForeignDuration } from "./foreign-duration-point.ts";
import type { Fetcher } from "./public-source.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { sourceChunk, sourceResponse } from "./source-failure.ts";
import type { Signal } from "./types.ts";

type Window = NonNullable<ReturnType<typeof foreignDurationWindow>>;
const key = "D.I.ZAR.ZI.EUR.S1311.B.A604.R20XX+R30XX.R.A.A._Z._Z.A";
const urlFor = (w: Window) => "https://api.statistiken.bundesbank.de/rest/data/BBSIS/" + key +
  "?format=sdmx_json&lang=en&startPeriod=" + w.from + "&endPeriod=" + w.through;
const location = (root: string, w: Window) => join(root, ".consensus/private-foreign-duration/v1", w.through + ".json");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const maxBytes = 32_768;
const mime = "application/vnd.sdmx.data+json;version=1.0.0";
const timeout = 15_000;
type Capture = {
  version: 1; url: string; status: number; contentType: string; serverDate: string;
  requestedAt: string; retrievedAt: string; raw: string; bodySha256: string;
};
type Receipt = { capture: Capture; sha256: string };

// Resolve the SDMX indices against *this response's* dimensions and attributes.
// Series order and the numeric indices of percentage values are not identities.
type Dimension = { id: string; keyPosition: number; values: {id: string; name: string}[] };
type Attribute = { id: string; values: ({name: string} | null)[] };
type Series = { attributes: number[]; observations: Record<string, [string | null, number, number?]> };
type Payload = {
  meta: { id: string; sender: {id: string}; test: boolean; prepared: string };
  data: {
    structure: {
      dimensions: { dataSet: Dimension[]; series: Dimension[]; observation: Dimension[] };
      attributes: { series: Attribute[]; observation: Attribute[] };
    };
    dataSets: { action: string; validFrom: string; series: Record<string, Series>; links: {rel: string; urn: string}[] }[];
  };
};
const dimensions = [
  "BBK_STD_FREQ", "BBK_SEIS_BEARER_REG", "BBK_SEIS_ITEM", "BBK_SEIS_VALUATION", "BBK_STD_CURRENCY",
  "BBK_SEIS_ISSUER_CLASS", "BBK_SEIS_LISTED_SUB", "BBK_SEIS_SECURITY_CLASS", "BBK_SEIS_MATURITY",
  "BBK_SEIS_INTEREST_TYPE", "BBK_SEIS_INTEREST_RATE", "BBK_SEIS_REDEMPTION", "BBK_SEIS_CERTIFICATE",
  "BBK_SEIS_COVERAGE", "BBK_SEIS_RATING",
];

function requireData(valid: unknown): asserts valid {
  if (!valid) throw Error("Invalid Bundesbank yield evidence");
}

function name(attribute: Attribute, index: number) {
  requireData(Number.isInteger(index) && index > 0 && attribute.values[0] === null);
  const result = attribute.values[index]?.name;
  requireData(typeof result === "string");
  return result;
}

function percent(s: string | null) {
  requireData(typeof s === "string" && /^-?(?:0|[1-9]\d?)\.\d\d$/.test(s) && s !== "-0.00");
  return Number(s);
}

/** Decode observations in date order. Each response supplies its own column
 * positions. Long downloads can start on a missing weekend, in which case
 * OBS_STATUS precedes the change field. The live window still requires both
 * endpoints and the original date-bounded capture. */
export function readGermanYieldSeries(c: Pick<Capture,"raw"|"retrievedAt"|"serverDate">,
  w: Pick<Window,"from"|"through">) {
  requireData(rangeInstant(c.retrievedAt) && Number.isFinite(Date.parse(c.serverDate)) &&
    /^\d{4}-\d\d-\d\d$/.test(w.from) && /^\d{4}-\d\d-\d\d$/.test(w.through) &&
    new Date(w.from).toISOString().slice(0,10) === w.from &&
    new Date(w.through).toISOString().slice(0,10) === w.through && w.from < w.through &&
    Date.parse(w.through) - Date.parse(w.from) < 2000 * 86_400_000);
  const packet = JSON.parse(c.raw) as Payload;
  const { meta, data } = packet;
  const [set] = data.dataSets;
  const { dimensions: d, attributes: a } = data.structure;
  // The API emits compact JSON. A different encoding, including duplicate
  // object keys, must be reviewed before it can drive a new observation.
  requireData(JSON.stringify(packet) === c.raw.trim() && meta.test === false && meta.sender.id === "BBK" &&
    meta.id === ("BBSIS." + key).replaceAll(".", "_").replace("+", "-") &&
    data.dataSets.length === 1 && set.action === "Replace" && set.links.length === 1 &&
    set.links[0].rel === "structure" &&
    set.links[0].urn === "urn:sdmx:org.sdmx.infomodel.datastructure.DataStructure=BBK:BBK_SEIS(1.0)");
  // prepared is rounded to seconds, validFrom includes milliseconds. Neither
  // is assumed to be the first release time of either observation.
  for (const at of [meta.prepared, set.validFrom]) {
    requireData(rangeInstant(at) && at.slice(0,10) >= w.through && at <= c.retrievedAt &&
      Date.parse(at) <= Date.parse(c.serverDate) + 999);
  }
  requireData(Date.parse(set.validFrom) <= Date.parse(meta.prepared) + 999);
  const dates = [];
  for (let t = Date.parse(w.from); t <= Date.parse(w.through); t += 86_400_000)
    dates.push(new Date(t).toISOString().slice(0,10));
  const expected = ["BBSIS", ...key.split("."), dates.join("+")];
  requireData(d.dataSet.length === 1 && d.series.length === dimensions.length && d.observation.length === 1);
  [d.dataSet[0], ...d.series, d.observation[0]].forEach((dim, i) => {
    requireData(dim.id === ["DATAFLOW", ...dimensions, "TIME_PERIOD"][i] && dim.keyPosition === i &&
      isDeepStrictEqual(dim.values.map(v => v.id), expected[i].split("+")) &&
      dim.values.every(v => v.name === v.id));
  });
  requireData(Object.keys(set.series).length === 2 && isDeepStrictEqual(a.series.map(v => v.id),
    ["TIME_FORMAT", "BBK_DECIMALS", "BBK_ID", "BBK_UNIT", "BBK_UNIT_MULT", "BBK_TITLE_ENG", "WEB_CATEGORY"]));
  const fields = a.observation.map(x => x.id);
  const changeColumn = fields.indexOf("BBK_DIFF_A"), statusColumn = fields.indexOf("OBS_STATUS");
  requireData(changeColumn >= 0 && (fields.length === 1 ||
    (fields.length === 2 && statusColumn >= 0)));
  const difference = a.observation[changeColumn], status = a.observation[statusColumn];
  function yields(years: 20 | 30) {
    const code = "R" + years + "XX";
    const index = d.series.map(dim => dim.id === "BBK_SEIS_MATURITY" ?
      dim.values.findIndex(v => v.id === code) : 0).join(":");
    const row = set.series[index];
    requireData(Array.isArray(row.attributes) && row.attributes.length === a.series.length);
    const fields = a.series.map((attr, i) => name(attr, row.attributes[i]));
    fields[3] = fields[3].toUpperCase();
    requireData(isDeepStrictEqual(fields, ["P1D", "2", "BBSIS." + key.replace("R20XX+R30XX", code),
      "PROZENT", "0", "Yields, derived from the term structure of interest rates, on listed Federal securities with annual coupon payments / residual maturity of " +
      years + ".0 years / daily data", "ZRZS"]));
    requireData(!Array.isArray(row.observations) && Object.keys(row.observations).length === dates.length);
    const values: (number | null)[] = [];
    let previous: number | null = null;
    for (let i = 0; i < dates.length; i++) {
      const point = row.observations[i];
      requireData(Array.isArray(point));
      const [value, ...indices] = point;
      const diff = indices[changeColumn], flag = indices[statusColumn];
      // SDMX-JSON can omit trailing, unset observation attributes. A
      // missing yield must still have an explicit K status.
      if (value === null) {
        requireData(status && flag && name(status, flag) === "K" &&
          ((indices.length === 2 && diff === 0) ||
            (previous === null && statusColumn === 0 && indices.length === 1)));
        values.push(null);
        continue;
      }
      // When the first numeric observation precedes a weekend the
      // Bundesbank can omit its trailing OBS_STATUS. The change, both
      // endpoint levels and explicit closures remain mandatory.
      const omittedStatus = i === 0 && statusColumn === 1 && changeColumn === 0 &&
        indices.length === 1 && status.values[0] === null;
      requireData(diff !== undefined && (omittedStatus ||
        (indices.length === a.observation.length && (!status || (flag === 0 && status.values[0] === null)))));
      const level = percent(value), change = percent(name(difference, diff));
      if (previous !== null)
        requireData(Math.round(level * 100) - Math.round(previous * 100) === Math.round(change * 100));
      previous = level;
      values.push(level);
    }
    return values;
  }
  return { dates, twenty: yields(20), thirty: yields(30), vintageAt: meta.prepared };
}

function parseBundesbank(c: Capture, w: Window) {
  const { twenty, thirty, vintageAt } = readGermanYieldSeries(c, w);
  const ends = (row: (number | null)[]): [number, number] => {
    const left = row[0], right = row.at(-1);
    requireData(left !== null && right != null);
    return [left, right];
  };
  return { pair: { twenty: ends(twenty), thirty: ends(thirty) }, vintageAt };
}

function replay(receipt: Receipt, cutoff: string): Signal {
  const w = foreignDurationWindow(cutoff), c = receipt.capture;
  requireData(w && Object.keys(receipt).length === 2 && c && Object.keys(c).length === 9 &&
    c.version === 1 && c.url === urlFor(w) && c.status === 200 &&
    c.contentType.toLowerCase().replaceAll(" ", "") === mime + ";charset=utf-8" &&
    rangeInstant(c.requestedAt) && rangeInstant(c.retrievedAt) && c.requestedAt > w.closedAt &&
    c.requestedAt <= c.retrievedAt && c.retrievedAt <= cutoff &&
    Date.parse(c.retrievedAt) - Date.parse(c.requestedAt) <= timeout);
  const server = Date.parse(c.serverDate);
  requireData(Number.isFinite(server) && new Date(server).toUTCString() === c.serverDate &&
    server > Date.parse(w.closedAt) && server <= Date.parse(c.retrievedAt) &&
    Date.parse(c.retrievedAt) - server <= 300_000 &&
    typeof c.raw === "string" && Buffer.byteLength(c.raw) <= maxBytes && sha(c.raw) === c.bodySha256 &&
    receipt.sha256 === sha(JSON.stringify(c)));
  let source;
  try { source = parseBundesbank(c, w); }
  catch { throw Error("Bundesbank SDMX series or observations differ"); }
  return foreignDurationSignal(source.pair, {
    vintageAt: source.vintageAt, retrievedAt: c.retrievedAt, sha256: receipt.sha256,
  }, cutoff);
}

async function readReceipt(path: string): Promise<Receipt | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  });
  if (!file) return null;
  try {
    const stat = await file.stat();
    requireData(stat.isFile() && !(stat.mode & 0o077) && stat.size > 0 && stat.size <= 3 * maxBytes);
    const bytes = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(bytes);
    requireData(bytesRead === stat.size);
    const raw = bytes.toString("utf8", 0, bytesRead);
    const receipt = JSON.parse(raw) as Receipt;
    requireData(receipt && JSON.stringify(receipt, null, 2) + "\n" === raw);
    return receipt;
  } finally { await file.close(); }
}

export async function loadForeignDuration(root: string, cutoff: string): Promise<Signal | null> {
  const w = foreignDurationWindow(cutoff);
  if (!w) return null;
  const receipt = await readReceipt(location(root, w));
  return receipt && replay(receipt, cutoff);
}

async function capture(w: Window, fetcher: Fetcher, clock: () => string): Promise<Receipt> {
  const url = urlFor(w), requestedAt = clock();
  requireData(rangeInstant(requestedAt) && requestedAt > w.closedAt && requestedAt < w.openAt);
  const response = await sourceResponse(fetcher, url, {
    redirect: "error", credentials: "omit", signal: AbortSignal.timeout(timeout),
    headers: { Accept: mime, "User-Agent": "The Daily Consensus public research https://thedailyconsensus.com" },
  });
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    requireData(!response.redirected && (!response.url || response.url === url) && response.status === 200);
    for (;;) {
      const { done, value } = await sourceChunk(reader);
      if (done) break;
      size += value.byteLength;
      requireData(size <= maxBytes);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const retrievedAt = clock();
  const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  const capture: Capture = {
    version: 1, url, status: response.status, contentType: response.headers.get("content-type") ?? "",
    serverDate: response.headers.get("date") ?? "", requestedAt, retrievedAt, raw, bodySha256: sha(raw),
  };
  return { capture, sha256: sha(JSON.stringify(capture)) };
}

export async function collectForeignDuration(root: string, fetcher: Fetcher = fetch, clock = () => new Date().toISOString()) {
  const at = clock(), w = foreignDurationWindow(at);
  if (!w) throw Error("No completed German yield pair is due for the next full session");
  const report = (row: Signal, requests: number) =>
    ({ status: "checked" as const, requests, through: w.through, summary: row.summary });
  const path = location(root, w);
  const existing = await readReceipt(path);
  if (existing) return report(replay(existing, at), 0);
  const fresh = await capture(w, fetcher, clock);
  const row = replay(fresh, fresh.capture.retrievedAt);
  await durableDirectory(dirname(path), 0o700);
  try { await durableJSON(path, fresh, true); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const winner = await readReceipt(path);
    requireData(winner && winner.capture.bodySha256 === fresh.capture.bodySha256);
    return report(replay(winner, clock()), 1);
  }
  return report(row, 1);
}

export async function verifyForeignDurationOriginals(root: string, signals: Signal[], cutoff: string) {
  validateForeignDuration(signals, cutoff);
  const row = signals.find(s => s.id === FOREIGN_DURATION_ID);
  if (row && !isDeepStrictEqual(row, await loadForeignDuration(root, cutoff)))
    throw Error("German government yields differ from the retained Bundesbank response");
}
