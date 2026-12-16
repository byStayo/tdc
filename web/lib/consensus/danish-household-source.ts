import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import {
  DANISH_ID, DANISH_METADATA, danishAmount, danishCSV, danishExpired, danishHouseholdSignal,
  danishWindow, validateDanishHouseholds,
} from "./danish-households.ts";
import { publicBytes, type Fetcher } from "./public-source.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import type { Signal } from "./types.ts";

async function directory(root: string, create: boolean) {
  const base = join(root,".consensus"), folder = join(base,"private-danish-households-v1");
  for (const path of [base,folder]) {
    if (create) await durableDirectory(path,0o700);
    const entry = await lstat(path);
    if (!entry.isDirectory() || (path === folder && (entry.mode & 0o077)))
      throw Error("Danish household receipts require an owner-only directory");
  }
  return folder;
}

const schema = "danish-household-statbank-v1";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const now = () => new Date().toISOString();
const types = { "1":"Stock", "2":"Transactions" };
const items = {
  "300":"3.0: Portfolio investments", "310":"3.1: Shares", "310N":"3.1.1: Listed",
  "310U":"3.1.2: Unlisted", "320":"3.2: Investment fund shares", "330":"3.3: Bonds",
};
const sector = "1400: Households, etc.", currency = "All currencies", country = "United States of America";
const dimensions: Record<string,Record<string,string>> = {
  DATA:types, INSTRUMENT:items, INDSEK:{"1400":sector}, VALUTA:{Z01:currency}, LAND:{US:country},
};
type Variable = { id:string; values:{id:string; text:string}[] };
type Doc = { url:string; text:string; sha256:string; retrievedAt:string };
type Packet = { schema:typeof schema; meta:Doc; data:Doc; confirmation:{sha256:string; retrievedAt:string} };
type Receipt = { packet:Packet; sha256:string };

// StatBank's update field is a local wall clock without an offset. Copenhagen
// uses UTC+1 or UTC+2. A nonexistent or ambiguous local time cannot identify a vintage.
const danishClock = new Intl.DateTimeFormat("sv-SE",{
  timeZone:"Europe/Copenhagen", year:"numeric", month:"2-digit", day:"2-digit",
  hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23",
});
function vintage(local: string) {
  if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(local) || !rangeInstant(local+".000Z"))
    throw Error("Missing StatBank update date");
  const candidates = [1,2].map(h => new Date(Date.parse(local+"Z") - h*3_600_000));
  const matches = candidates.filter(d => danishClock.format(d).replace(" ","T") === local);
  if (matches.length !== 1) throw Error("Uncertain StatBank clock");
  return matches[0].toISOString();
}

function unpack(doc: Doc, url: string, cutoff: string) {
  if (doc.url !== url || !rangeInstant(doc.retrievedAt) || doc.retrievedAt > cutoff ||
      typeof doc.text !== "string" || !doc.text || hash(doc.text) !== doc.sha256)
    throw Error("Invalid StatBank original");
  return doc.text.replace(/^\uFEFF/,"");
}

function latest(doc: Doc, cutoff: string) {
  const metadata = JSON.parse(unpack(doc,DANISH_METADATA,cutoff));
  const variables: Variable[] = metadata.variables;
  if (metadata.id !== "DNPI" || metadata.active !== true || metadata.unit !== "m DKK" ||
      metadata.suppressedDataValue !== "0" || !Array.isArray(variables) ||
      !isDeepStrictEqual(variables.map(d => d.id),[...Object.keys(dimensions),"Tid"]))
    throw Error("StatBank table or measurement unit changed");
  for (const d of variables.slice(0,-1)) {
    const labels = new Map(d.values.map(v => [v.id,v.text.trim()]));
    if (labels.size !== d.values.length ||
        Object.entries(dimensions[d.id]).some(([k,v]) => labels.get(k) !== v))
      throw Error("StatBank dimensions changed");
  }
  const periods = variables.at(-1)!.values;
  if (!Array.isArray(periods) || !periods.length || periods.length > 1200 ||
      periods.some((p,i) => p.text !== p.id || p.id !==
        (2005 + Math.floor(i/12))+"M"+String(i%12+1).padStart(2,"0")))
    throw Error("Incomplete StatBank monthly calendar");
  const last = periods.at(-1)!.id;
  const vintageAt = vintage(metadata.updated);
  if (vintageAt > doc.retrievedAt || vintageAt.slice(0,10) <= danishWindow(last)[2])
    throw Error("StatBank update is out of sequence");
  return { last, vintageAt, filename:last+"-"+vintageAt.replace(/[-:]/g,"").replace(".000","")+".json" };
}

function readMonths(body: string, last: string) {
  const lines = body.replace(/\r?\n$/,"").split(/\r?\n/);
  const dates = danishWindow(last);
  const months = dates.map(d => d.slice(0,7).replace("-","M"));
  if (lines.shift() !== "DATA;INSTRUMENT;INDSEK;VALUTA;LAND;TID;INDHOLD" || lines.length !== 36)
    throw Error("Incomplete StatBank household table");
  const values = new Map<string,number>();
  for (const line of lines) {
    const [kind,label,holder,denomination,area,month,raw,...rest] = line.split(";");
    const item = Object.keys(items).find(k => items[k as keyof typeof items] === label?.trim());
    const key = [kind,item,month].join("/");
    // The StatBank table reserves zero as its suppressed value. An ambiguous
    // zero cannot establish a reported flat month or complete a missing total.
    if (rest.length || !Object.values(types).includes(kind) || !item || holder !== sector ||
        denomination !== currency || area !== country || !months.includes(month) || values.has(key) ||
        !/^-?[1-9]\d*$/.test(raw) || !danishAmount(Number(raw)) || (kind === types[1] && Number(raw) < 0))
      throw Error("Unverified StatBank household row");
    values.set(key,Number(raw));
  }
  return months.map((month,i) => {
    function amounts(kind: string) {
      const read = (item: keyof typeof items) => values.get([kind,item,month].join("/"))!;
      const portfolio = read("300"), listed = read("310N"), shares = read("310");
      const funds = read("320"), bonds = read("330");
      // Integer DKK millions. Allow only the sum of the rounding errors of
      // the components and their published total, for each identity separately.
      if (Math.abs(portfolio - shares - funds - bonds) > 2 || Math.abs(shares - listed - read("310U")) > 1)
        throw Error("Danish portfolio components disagree");
      return { portfolio, listed, funds, bonds };
    }
    return { date:dates[i], stock:amounts(types[1]), flow:amounts(types[2]) };
  });
}

function replay(receipt: Receipt, filename: string, cutoff: string) {
  const { packet, sha256 } = receipt;
  if (!rangeInstant(cutoff) || packet.schema !== schema || hash(JSON.stringify(packet)) !== sha256)
    throw Error("Changed StatBank receipt");
  const { meta, data, confirmation } = packet;
  if (!rangeInstant(confirmation.retrievedAt) || confirmation.retrievedAt > cutoff ||
      confirmation.sha256 !== meta.sha256) throw Error("StatBank vintage changed during collection");
  const { last, vintageAt, filename:expected } = latest(meta,data.retrievedAt);
  if (filename !== expected) throw Error("Incorrect StatBank vintage");
  const rows = readMonths(unpack(data,danishCSV(last),confirmation.retrievedAt),last);
  const { stock, flow } = rows[2];
  return danishHouseholdSignal({
    purchases:rows.map(row => ({ date:row.date,value:row.flow.listed })),
    ...stock, previousListed:rows[1].stock.listed, portfolioPurchases:flow.portfolio,
    retrievedAt:confirmation.retrievedAt, vintageAt, sha256,
  },cutoff);
}

async function download(url: string, fetcher: Fetcher): Promise<Doc> {
  const doc = await publicBytes(url,fetcher,80_000,url===DANISH_METADATA ? "application/json" : "text/csv");
  const text = new TextDecoder("utf-8",{ fatal:true,ignoreBOM:true }).decode(doc.bytes);
  return { url, text, sha256:doc.sha256, retrievedAt:doc.retrievedAt };
}

export async function collectDanishHouseholds(root: string, fetcher: Fetcher = fetch): Promise<Signal> {
  const meta = await download(DANISH_METADATA,fetcher);
  const { last, filename } = latest(meta,now());
  const folder = await directory(root,true), file = join(folder,filename);
  const prior = await readResearchReceipt<Receipt>(file);
  if (prior) {
    if (prior.packet.meta.sha256 !== meta.sha256) throw Error("Different StatBank metadata for the same vintage");
    return replay(prior,filename,now());
  }
  const data = await download(danishCSV(last),fetcher);
  const { sha256, retrievedAt } = await download(DANISH_METADATA,fetcher);
  const packet:Packet = { schema, meta, data, confirmation:{sha256,retrievedAt} };
  const receipt = { packet, sha256:hash(JSON.stringify(packet)) };
  const signal = replay(receipt,filename,now());
  try { await durableJSON(file,receipt,true); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const concurrent = await readResearchReceipt<Receipt>(file);
    if (!concurrent || concurrent.packet.data.sha256 !== data.sha256 || concurrent.packet.meta.sha256 !== meta.sha256)
      throw Error("Different StatBank captures for one vintage");
    return replay(concurrent,filename,now());
  }
  return signal;
}

export async function loadDanishHouseholds(root: string, cutoff: string): Promise<Signal|null> {
  if (!rangeInstant(cutoff)) throw Error("Invalid Danish household cutoff");
  let folder: string, files: string[];
  try {
    folder = await directory(root,false);
    files = await readdir(folder);
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  for (const filename of files.filter(n => /^20\d\dM\d\d-\d{8}T\d{6}Z\.json$/.test(n)).sort().reverse()) {
    const last = filename.slice(0,7);
    if (danishExpired(danishWindow(last)[2],cutoff)) return null;
    const receipt = await readResearchReceipt<Receipt>(join(folder,filename));
    if (!receipt || receipt.sha256 !== hash(JSON.stringify(receipt.packet)))
      throw Error("Missing or changed StatBank capture");
    if (receipt.packet.confirmation.retrievedAt > cutoff) continue;
    return replay(receipt,filename,cutoff);
  }
  return null;
}

export async function verifyDanishHouseholdOriginals(root: string, signals: Signal[], cutoff: string) {
  validateDanishHouseholds(signals,cutoff);
  const reading = signals.find(s => s.id === DANISH_ID);
  if (reading && !isDeepStrictEqual(reading,await loadDanishHouseholds(root,cutoff)))
    throw Error("Danish household comparison differs from its originals");
}
