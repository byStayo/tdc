import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { durableJSON } from "../lib/publication-storage.ts";
import { extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import { parseTxo, txoSign, requireTxo as check, type Turnover } from "../lib/consensus/txo-turnover.ts";

const path = fileURLToPath(import.meta.url);
export const web = resolve(path, "../..");
export const method = "txo-turnover-v1";
export const policy = "f673f9b7f9ae8d0be749ace572154724c06c65c6c44f5723c4d63fccdbb3ba5d";
const releases = "56e0651c9a7f05266a1dccc6cfe6454e2ae36275ee9ce0e048a77736b6ba338c";
export const folder = join(web, ".consensus/private-research", method);
export const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
export type Revision = { date: string; at: string; sha: string };
export type Original = { url: string; received: string; hash: string; csv: string };
const url = (revision: Revision) => "https://raw.githubusercontent.com/Conan-try/Taiwan-number-one/" +
  revision.sha + "/data/raw/PutCallRatio.csv";
const sessions = extendedResearchSessions("2026-07-07", "2026-10-30");

export function verifySchedule(entries: Revision[]) {
  check(Array.isArray(entries) && entries.length === 82 && sessions.length === 83, "release count");
  return entries.map((entry, i) => {
    const { date, sha: hash, at } = entry;
    const begin = Date.parse(date + "T06:00:00.000Z");
    const target = sessions[i + 1];
    const decision = newYorkTimestamp(target.replaceAll("-", "") + "T080000");
    check(sessions[i] === date && /^[a-f0-9]{40}$/.test(hash) && decision &&
      Date.parse(at) >= begin && Date.parse(at) < begin + 86400000 && new Date(at).toISOString() === at &&
      at < decision, "revision calendar " + sessions[i]);
    return { ...entry, target, decision };
  });
}

export async function fetchReport(revision: Revision, fetcher: typeof fetch = fetch): Promise<Original> {
  check(/^[0-9a-f]{40}$/.test(revision.sha), "commit");
  const source = url(revision);
  const res = await fetcher(source, {
    headers: { "User-Agent": "DailyConsensus/1.0 (+https://thedailyconsensus.com)", Accept: "text/plain, text/csv" },
    signal: AbortSignal.timeout(20000), redirect: "error", credentials: "omit"
  });
  check(res.status === 200 && res.url === source && res.body &&
    /^text\/(?:plain|csv)(?:;|$)/i.test(res.headers.get("content-type") ?? ""), "delivery " + revision.date);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      check(size <= 5000, "size");
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const body = Buffer.concat(chunks);
  const csv = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body);
  check(Buffer.from(csv).equals(body), "encoding");
  return { url: source, received: new Date().toISOString(), hash: sha(body), csv };
}

export function verifyReport(r: Revision, record: Original) {
  check(record.url === url(r) && sha(record.csv) === record.hash &&
    Date.parse(record.received) >= Date.parse(r.at) && new Date(record.received).toISOString() === record.received &&
    Date.parse(record.received) <= Date.now(), "receipt " + r.date);
  const data = parseTxo(record.csv);
  check(data[0].date <= r.date, "future observation " + r.date);
  return data;
}

export function combineReports(series: Map<string, Turnover>, data: Turnover[]) {
  let overlap = !series.size;
  for (const row of data) {
    const other = series.get(row.date);
    check(!other || isDeepStrictEqual(other, row), "conflicting releases " + row.date);
    if (other) overlap = true;
  }
  check(overlap, "disjoint reports");
  for (const row of data) series.set(row.date, row);
}

export async function getReports(collect = false) {
  const manifest = await readFile(join(web, "scripts/txo-releases.json"));
  check(sha(manifest) === releases && sha(await readFile(join(web, "docs/TXO_TURNOVER_STUDY.md"))) === policy, "protocol");
  const revisions = verifySchedule(JSON.parse(manifest.toString("utf8")));
  const series = new Map<string, Turnover>();
  const inputs = [], missed = [], rows = [];
  let downloaded = 0;
  for (const r of revisions) {
    const file = join(folder, "source", r.date + ".json");
    const original = await readResearchReceipt<Original>(file);
    check(collect || original, "missing receipt " + r.date + ", run --collect first");
    if (!original && downloaded++) await pause(625);
    const saved = original ?? await fetchReport(r);
    const data = verifyReport(r, saved);
    combineReports(series, data);
    if (!original) await durableJSON(file, saved, true);
    inputs.push({ date: r.date, hash: saved.hash, last: data[0].date });
    if (data[0].date < r.date) missed.push({ date: r.date, last: data[0].date });
    else rows.push({ date: r.date, target: r.target, decision: r.decision, evidence: r.at,
      window: data.slice(0, 6).map(row => row.date), sign: txoSign(data) });
  }
  const ordered = Array.from(series.keys()).sort().reverse();
  for (const row of rows) {
    const i = ordered.indexOf(row.date);
    check(isDeepStrictEqual(ordered.slice(i, i + 6), row.window), "nonconsecutive local window");
  }
  return { method, policy, releases, inputs, missed, rows };
}

if (process.argv[1] && resolve(process.argv[1]) === path) {
  check(process.argv.length === 3 && process.argv[2] === "--collect", "expected --collect");
  const r = await getReports(true);
  console.log(JSON.stringify({ reports: r.inputs.length, missing: r.missed, eligible: r.rows.length, panel: sha(JSON.stringify(r)) }));
}
