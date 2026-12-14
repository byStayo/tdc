import { createHash } from "node:crypto";
import { join } from "node:path";
import { acquirePublicationLock, finishPublicationLock } from "../publication-lock.ts";
import { durableJSON } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { tradingCoverageWindow } from "./sentisense-social.ts";
import { newYorkDate } from "./time.ts";

export const wsbHistory = "https://lite.marketgrep.com/api/sentiment-report/history";
export const wsbTerms = "https://lite.marketgrep.com/license/";
const url = wsbHistory + "?limit=40&markdown=false";
const version = "marketgrep-coverage-v1";
const file = (root: string) => join(root, ".editorial/marketgrep-current.json");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const time = () => new Date().toISOString();
const expectedHistory = (day: string) => exchangeSessions(
  new Date(Date.parse(day) - 30 * 86400000).toISOString().slice(0, 10), day,
).slice(-15);
const instant = (s: unknown): s is string => typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
type Rights = { _license: string; _terms: string; _canonical: string; _attribution: string };
const validTerms = (r: Rights) => r?._attribution === "MarketGrep (marketgrep.com)" &&
  r._canonical === wsbHistory && r._terms === wsbTerms && typeof r._license === "string" &&
  sha(r._license) === "5b0524922ef7d54ddb0dbb30ae37afaf5d3b3f2624c8717dfabf0e4e40d28fb5";

// Preserve microseconds when comparing an update with a session edge.
function us(text: unknown) {
  if (typeof text !== "string") throw Error("Missing update time");
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(text);
  if (!m) throw Error("Unexpected source clock");
  const stamp = m[1] + "T" + m[2] + ".000Z";
  if (!instant(stamp)) throw Error("Invalid source clock");
  return Date.parse(stamp) * 1000 + Number((m[3] ?? "").padEnd(6, "0"));
}

export function wsbCheck(response: unknown, checkedAt: string) {
  if (!instant(checkedAt)) throw Error("Invalid coverage cutoff");
  const r = response as Rights & { count: number; runs: Record<string, unknown>[] };
  if (!validTerms(r) || !Array.isArray(r.runs) || r.count !== r.runs.length || r.count < 1 || r.count > 40)
    throw Error("MarketGrep licence or history changed");
  const { _license, _terms, _canonical, _attribution } = r;
  const dates = wsbDates(r.runs, checkedAt);
  const window = tradingCoverageWindow(checkedAt);
  return {
    method: version, privateOnly: true as const, checkedAt, expiresAt: window.expiresAt, day: window.day,
    rights: { _license, _terms, _canonical, _attribution }, ...dates
  };
}

export function wsbDates(runs: Record<string, unknown>[], checkedAt: string) {
  const window = tradingCoverageWindow(checkedAt);
  const dates = expectedHistory(window.day);
  if (dates.length !== 15 || dates.at(-1) !== window.day) throw Error("Unreviewed session history");
  const paired: string[] = [];
  const invalid: string[] = [];
  for (const date of dates) {
    const session = exchangeSession(date)!;
    const match = (key: "premarket" | "postclose") => {
      const rows = runs.filter(row => row?.report_date === date && row.session === key);
      if (rows.length !== 1) return false;
      const row = rows[0];
      const updated = us(row.updated_at);
      return updated <= us(checkedAt) && newYorkDate(new Date(Math.floor(updated / 1000)).toISOString()) === date &&
        (key === "premarket" ? updated < us(session.openAt) : updated > us(session.closeAt)) &&
        typeof row.score === "number" && Number.isFinite(row.score) && Math.abs(row.score) <= 1 &&
        [row.posts, row.comments].every(n => Number.isSafeInteger(n) && Number(n) > 0);
    };
    if (match("premarket") && match("postclose")) paired.push(date);
    else invalid.push(date);
  }
  // No report narrative, quotations, scores, individual posts or derived calls
  // survive the in-memory check. These are feed coverage dates only.
  return { paired, invalid };
}

type Check = ReturnType<typeof wsbCheck>;
export async function readWsbCheck(root: string, asOf: string) {
  const receipt = await readResearchReceipt<{ data: Check; sha256: string }>(file(root));
  if (!receipt || !instant(asOf)) return null;
  const { data } = receipt;
  const fields = (item: object, keys: string[]) => Object.keys(item).sort().join(",") === keys.sort().join(",") &&
    Object.keys(item).length === keys.length;
  if (!data || !fields(receipt, ["data", "sha256"]) ||
    !fields(data, ["method", "privateOnly", "day", "checkedAt", "expiresAt", "rights", "paired", "invalid"]) ||
    !data.rights || !fields(data.rights, ["_terms", "_license", "_canonical", "_attribution"])) return null;
  if (data?.method !== version || data.privateOnly !== true || !validTerms(data.rights) ||
    !instant(data.checkedAt) || data.checkedAt > asOf || sha(JSON.stringify(data)) !== receipt.sha256 ||
    !Array.isArray(data.paired) || !Array.isArray(data.invalid) ||
    ![...data.paired, ...data.invalid].every(day => typeof day === "string")) return null;
  const window = tradingCoverageWindow(data.checkedAt);
  if (window.day !== data.day || data.expiresAt !== window.expiresAt || asOf >= data.expiresAt) return null;
  const expected = expectedHistory(data.day);
  if (expected.length !== 15 || expected.at(-1) !== data.day ||
    JSON.stringify(expected) !== JSON.stringify([...data.paired, ...data.invalid].sort())) return null;
  return { day: data.day, checkedAt: data.checkedAt, expiresAt: data.expiresAt, matched: data.paired.length, complete: data.paired.includes(data.day) };
}

export async function captureWsbCheck(root: string, fetcher = fetch, clock = time) {
  const release = await acquirePublicationLock(root, "private-wsb-coverage");
  let failure: { error: unknown } | undefined;
  try {
    const start = clock();
    if (!instant(start)) throw Error("Invalid collection time");
    const existing = await readWsbCheck(root, start);
    if (existing && (existing.complete || Date.parse(start) - Date.parse(existing.checkedAt) < 3600000)) return { status: "cached", ...existing };
    const response = await fetcher(url, {
      redirect: "error", signal: AbortSignal.timeout(15000), cache: "no-store",
      headers: { Accept: "application/json", "User-Agent": "The Daily Consensus public research https://thedailyconsensus.com" }
    });
    if (response.status !== 200 || !response.body || response.headers.get("link") !== '<' + wsbTerms + '>; rel="license"' ||
      !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? ""))
      throw Error("MarketGrep delivery unavailable");
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let size = 0;
    for (; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > 1_000_000) { await reader.cancel(); throw Error("MarketGrep delivery too large"); }
      chunks.push(value);
    }
    const now = clock();
    if (!instant(now) || now < start || now >= tradingCoverageWindow(start).expiresAt) throw Error("New York day changed during delivery");
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw Error("Malformed MarketGrep delivery"); }
    const data = wsbCheck(body, now);
    await durableJSON(file(root), { data, sha256: sha(JSON.stringify(data)) });
    const verified = await readWsbCheck(root, now);
    if (!verified) throw Error("Invalid MarketGrep coverage receipt");
    return { status: "checked", ...verified };
  } catch (error) { failure = { error }; throw error; }
  finally { await finishPublicationLock(release, failure); }
}
