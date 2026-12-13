import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { publicBytes, type Fetcher } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";
import { fundAccession, fundManagers, type FundFiling, type FundQuarter, type ManagerFunds } from "./manager-identity.ts";
import { MANAGER_FUNDS_ID, managerFundsSignal, secInstant, filingAvailable } from "./manager-funds.ts";
import type { Signal } from "./types.ts";

const folder = (root: string) => join(root, ".consensus/private-etf-13f/v1");
const state = (root: string) => join(folder(root), "latest.json");
const hash = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const now = () => new Date().toISOString();
const parser = fileURLToPath(new URL("../../scripts/manager_funds.py", import.meta.url));
const run = promisify(execFile);
type Manager = typeof fundManagers[number];
type Original = { url: string; retrievedAt: string; sha256: string; gzip: string };
type Verified = Omit<Original, "gzip"> & { bytes: Buffer };
type State = { checkedAt: string; catalog: string[]; sha256: string | null };
type Entry = Omit<FundFiling, "amendment"> & { period: string; form: string };
type Parsed = Omit<FundQuarter, "period" | "filings"> & { affiliates: string[] };

export function managerFilings(raw: unknown, manager: Manager, retrievedAt: string): Entry[] {
  const { cik, name, filings } = raw as { cik: string; name: string; filings?: { recent?: Record<string, string[]> } };
  const r = filings?.recent;
  if (String(cik).padStart(10,"0") !== manager.cik || name !== manager.name || !secInstant(retrievedAt) ||
      !r || !["form", "filingDate", "acceptanceDateTime", "reportDate", "accessionNumber"].every(k =>
        Array.isArray(r[k]) && r[k].length === r.form.length) || r.form.length > 2000)
    throw Error("Unverified SEC submissions identity");
  const result: Entry[] = [];
  for (let i = 0; i < r.form.length; i++) {
    const form = r.form[i];
    if (!form.startsWith("13F-")) continue;
    const period = r.reportDate[i], filed = r.filingDate[i], accession = r.accessionNumber[i], accepted = r.acceptanceDateTime[i];
    if (!/^20\d\d-(03-31|06-30|09-30|12-31)$/.test(period)) throw Error("Unknown manager report date");
    if (period < "2026-06-30") continue;
    if (filingAvailable({ accepted, filed }) > retrievedAt ||
        !/^\d{10}-\d\d-\d{6}$/.test(accession) || filed <= period ||
        !["13F-HR", "13F-HR/A"].includes(form)) throw Error("Unexpected SEC notice or reporting date");
    result.push({ form, period, filed, accession, accepted });
  }
  if (new Set(result.map(r => r.accession)).size !== result.length) throw Error("Duplicate SEC filing");
  return result;
}

export function seriesForQuarter(entries: Entry[], period: string) {
  const list = entries.filter(e => e.period === period).sort((a,b) => a.accepted.localeCompare(b.accepted));
  if (list.length < 1 || list.length > 4) throw Error("Missing or ambiguous 13F chain");
  return list.map(({ form, filed, accepted, accession }, i) => {
    if (form !== (i ? "13F-HR/A" : "13F-HR") || (i > 0 && list[i-1].accepted >= accepted))
      throw Error("Need one original before a restatement");
    return { filed, accepted, accession, amendment:i };
  });
}

function decoded(raw: Original, url: string, limit: number, cutoff: string): Verified {
  if (raw.url !== url || !secInstant(raw.retrievedAt) || raw.retrievedAt > cutoff)
    throw Error("Wrong or late SEC capture");
  const bytes = gunzipSync(Buffer.from(raw.gzip, "base64"), { maxOutputLength: limit });
  if (!bytes.length || hash(bytes) !== raw.sha256) throw Error("Changed SEC original");
  return { url, retrievedAt:raw.retrievedAt, sha256:raw.sha256, bytes };
}

async function verifyTable(manager: Manager, period: string, f: FundFiling, cover: Buffer, table: Buffer): Promise<Parsed> {
  const identity = JSON.stringify({ cik:manager.cik, name:manager.name, period, amendment:f.amendment });
  const task = run("python3", ["-B", parser], { timeout: 30000, maxBuffer: 8192, encoding:"utf8" });
  task.child.stdin!.on("error", () => { /* The process exit and bounded response are authoritative. */ });
  task.child.stdin!.write(identity + "\n" + cover.length + "\n");
  task.child.stdin!.write(cover);
  task.child.stdin!.end(table);
  const { stdout } = await task;
  return JSON.parse(stdout);
}

// The three mutable catalogues are checked together. Accessions and original
// documents are immutable. Even a complete restatement must replay its predecessor.
async function verifyPanel(root: string, cutoff: string, saved: State | null, fetcher?: Fetcher) {
  let nextAt = 0;
  const dir = folder(root);
  const catalog: string[] = [], manifests: string[][] = [];
  const read = async (url: string, limit: number, index?: number) => {
    const mutable = index !== undefined;
    const address = mutable ? saved?.catalog[index] : hash(url);
    if (address !== undefined && !/^[a-f0-9]{64}$/.test(address)) throw Error("Unknown catalogue digest");
    const dest = mutable ? "catalogs" : "originals";
    const file = (key: string) => join(dir, dest, key + ".json");
    const prior = address ? await readResearchReceipt<Original>(file(address)) : null;
    let raw: Original;
    if (prior) raw = prior;
    else {
      if (!fetcher || saved) throw Error("An original 13F delivery is missing");
      await delay(Math.max(0, nextAt - Date.now()));
      nextAt = Date.now() + 500;
      const { bytes, sha256, retrievedAt } = await publicBytes(url, fetcher, limit);
      raw = { url, sha256, retrievedAt, gzip:gzipSync(bytes).toString("base64") };
      if (raw.gzip.length > 3950000) throw Error("Compressed SEC document exceeds its budget");
      await durableDirectory(join(dir,dest), 0o700);
      await durableJSON(file(mutable ? hash(JSON.stringify(raw)) : hash(url)), raw, true);
    }
    const record = decoded(raw, url, limit, saved ? cutoff : now());
    if (mutable) {
      const sha = hash(JSON.stringify(raw));
      if (saved && sha !== address) throw Error("Different SEC catalogue");
      catalog.push(sha);
    } else manifests.push([url, raw.retrievedAt, raw.sha256]);
    return record;
  };
  const sources: Entry[][] = [];
  for (const [i, manager] of fundManagers.entries()) {
    const doc = await read("https://data.sec.gov/submissions/CIK" + manager.cik + ".json", 3800000, i);
    if (newYorkDate(doc.retrievedAt) !== newYorkDate(cutoff)) throw Error("Manager catalogues need a same-day check");
    sources.push(managerFilings(JSON.parse(doc.bytes.toString("utf8")), manager, doc.retrievedAt));
  }
  const periods = [...new Set(sources[0].map(f=>f.period))].filter(p=>sources.every(s=>s.some(f=>f.period===p))).sort().reverse();
  if (periods.length < 2) throw Error("Two matched quarters needed");
  const panel: ManagerFunds = [];
  const seen = new Set(fundManagers.map(m => String(m.cik)));
  for (const [i, manager] of fundManagers.entries()) {
    let affiliates: string[] | undefined;
    const quarter = async (period: string): Promise<FundQuarter> => {
      const filings = seriesForQuarter(sources[i], period);
      let selected: Parsed | undefined;
      for (const f of filings) {
        const base = fundAccession(manager.cik, f.accession);
        const index = await read(base + "index.json", 190000);
        const directory = JSON.parse(index.bytes.toString("utf8"))?.directory;
        const files = directory?.item as {name: string; size: string}[];
        if (!Array.isArray(files) || files.length > 40 || directory.name !== new URL(base).pathname.slice(0,-1))
          throw Error("Invalid EDGAR directory");
        const documents = files.filter(item => /\.xml$/i.test(item.name));
        const tableName = documents.find(d=>d.name!=="primary_doc.xml")?.name;
        if (documents.length !== 2 || !documents.some(d=>d.name==="primary_doc.xml") ||
            !tableName || !/^[a-z\d_.-]+\.xml$/i.test(tableName)) throw Error("Ambiguous 13F table");
        const cover = await read(base + "primary_doc.xml", 90000);
        const table = await read(base + tableName, 15500000);
        for (const doc of [index, cover, table]) {
          if (doc.retrievedAt < filingAvailable(f) || (doc !== index &&
              documents.filter(d => base + d.name === doc.url && Number(d.size) === doc.bytes.length).length !== 1))
            throw Error("13F filing timing or byte count differs");
        }
        selected = await verifyTable(manager, period, f, cover.bytes, table.bytes);
      }
      if (!selected || (affiliates && !isDeepStrictEqual(affiliates, selected.affiliates)))
        throw Error("Changed filing group");
      affiliates = selected.affiliates;
      return { period, filings, entries:selected.entries, omissionFlagAbsent:selected.omissionFlagAbsent,
        positions:selected.positions };
    };
    const current = await quarter(periods[0]), previous = await quarter(periods[1]);
    for (const cik of affiliates ?? []) {
      if (seen.has(cik)) throw Error("Potentially overlapping reporting groups");
      seen.add(cik);
    }
    panel.push({ cik:manager.cik, current, previous });
  }
  const checkedAt = saved ? cutoff : now();
  if (newYorkDate(checkedAt) !== newYorkDate(cutoff)) throw Error("SEC collection crossed midnight");
  const stamp = manifests.map(row => row[1]).sort().at(-1)!;
  const sha256 = hash(JSON.stringify(manifests));
  if (saved && sha256 !== saved.sha256) throw Error("Different 13F originals");
  return { signal:managerFundsSignal(panel, stamp, sha256, checkedAt), receipt:{ catalog, checkedAt, sha256 } };
}

export async function loadManagerFunds(root: string, cutoff: string) {
  const last = await readResearchReceipt<State>(state(root));
  if (!last?.sha256) return null;
  if (!secInstant(last.checkedAt) || last.checkedAt > cutoff || !Array.isArray(last.catalog) ||
      last.catalog.length !== fundManagers.length) throw Error("Unverified SEC check");
  if (newYorkDate(last.checkedAt) !== newYorkDate(cutoff)) return null;
  const { signal } = await verifyPanel(root, last.checkedAt, last);
  return signal;
}

async function keepCheck(root: string, receipt: State) {
  // Preserve the exact three catalogue versions behind each successful daily
  // check. A later outage or amended filing may change the mutable pointer.
  const checks = join(folder(root), "checks");
  const file = join(checks, hash(JSON.stringify(receipt)) + ".json");
  const previous = await readResearchReceipt<State>(file);
  if (previous) {
    if (!isDeepStrictEqual(previous, receipt)) throw Error("Different SEC catalogue receipt");
    return;
  }
  await durableDirectory(checks, 0o700);
  await durableJSON(file, receipt, true);
}

export async function collectManagerFunds(root: string, fetcher: Fetcher = fetch) {
  const cutoff = now();
  await durableDirectory(folder(root), 0o700);
  try {
    const prior = await loadManagerFunds(root, cutoff);
    if (prior) {
      const saved = await readResearchReceipt<State>(state(root));
      if (!saved || saved.sha256 !== prior.source.sha256) throw Error("SEC check changed");
      await keepCheck(root, saved);
      return prior;
    }
    const { signal, receipt } = await verifyPanel(root, cutoff, null, fetcher);
    await keepCheck(root, receipt);
    await durableJSON(state(root), receipt);
    return signal;
  } catch (error) {
    await durableJSON(state(root), { catalog:[], checkedAt:now(), sha256:null });
    throw error;
  }
}

export async function verifyManagerOriginals(root: string, signals: Signal[], cutoff: string) {
  const row = signals.find(s=>s.id===MANAGER_FUNDS_ID);
  if (row && !isDeepStrictEqual(row, await loadManagerFunds(root,cutoff))) throw Error("13F observations differ from source");
}
