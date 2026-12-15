import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { closingChart, decodeFiveDay, readClosingChart, type ChartDocument, type prepareMorningTape } from "./morning-tape-source.ts";
import { HOUR_PREFIX, priorHourSignals, priorHourWindow, type HourCounts } from "./prior-hours.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { sentisenseCredential, sentisenseResponse } from "./sentisense.ts";
import type { Snapshot } from "./types.ts";

const account = (root: string) => join(root, ".consensus", "private-sentisense");
const folder = (root: string) => join(account(root), "intraday-review");
const path = (root: string, fund: RangeFund, stamp: string) => join(folder(root), fund + "-5D-" + stamp.slice(0, 10) + ".json");
const now = () => new Date().toISOString();
const hour = 3_600_000;

/** The existing decoder checks the full chart, adjustment, exchange
 * calendar, 26 regular slots and the raw bytes. No prior close is used. */
export function hoursFromChart(doc: ChartDocument, fund: RangeFund, cutoff: string): HourCounts {
  const w = priorHourWindow(cutoff);
  if (!w) throw Error("No prior full session to review");
  const { retrievedAt, sha256, session } = closingChart(doc, fund, cutoff);
  const bars = decodeFiveDay(doc, fund, retrievedAt, cutoff);
  function count(start: number, label: "pre" | "regular") {
    const rows = bars.filter(b => b.timestamp >= start && b.timestamp < start + hour);
    if (rows.length !== 4 || rows.some((b, i) => b.session !== label || b.timestamp !== start + i * hour / 4))
      return null;
    return rows.filter(b => b.close > b.open).length;
  }
  const before = count(Date.parse(w.openAt) - hour, "pre");
  const first = count(Date.parse(w.openAt), "regular"), last = count(Date.parse(w.closeAt) - hour, "regular");
  if (first === null || last === null || w.session !== session) throw Error("Incomplete prior regular hours");
  // Only compare the prior day with itself. The regular chart verifier
  // requires all 26 bars. A premarket comparison needs the first bar, the
  // entire final hour and activity in every earlier New York clock hour.
  const open=Date.parse(w.openAt), start=open-330*60_000;
  const regular=bars.filter(b=>b.timestamp>=open && b.timestamp<Date.parse(w.closeAt));
  const regularDirection=Math.sign(regular.at(-1)!.close-regular[0].open);
  const pre=bars.filter(b=>b.timestamp>=start && b.timestamp<open);
  let premarket: HourCounts["premarket"]=null;
  if (before!==null && pre[0]?.timestamp===start &&
      [1,2,3].every(h=>pre.some(b=>b.timestamp>=start+h*hour && b.timestamp<start+(h+1)*hour))) {
    // Report only the sign at one decimal percent precision, like the
    // primary comparison. Use exact decimal arithmetic at the 5 bp edge.
    const base=pre[0].open, end=pre.at(-1)!.close;
    const ticks=(n:number)=>Math.round(n*100_000_000);
    if ([base,end].every(n=>Number.isSafeInteger(ticks(n)) && ticks(n)/100_000_000===n)) {
      const move=BigInt(ticks(end)-ticks(base))*2000n;
      const bound=BigInt(ticks(base));
      premarket={direction:move>=bound ? 1 : move<=-bound ? -1 : 0,intervals:pre.length};
    }
  }
  return { session, fund, retrievedAt, sha256, before, first, last, regularDirection, premarket };
}

export async function readPriorHours(root: string, cutoff: string) {
  const rows: HourCounts[] = [], invalid: RangeFund[] = [];
  if (!priorHourWindow(cutoff)) return { rows, invalid };
  for (const fund of RANGE_FUNDS) {
    try {
      const selected = await readClosingChart(root, fund, cutoff);
      if (!selected) continue;
      const doc = await readResearchReceipt<ChartDocument>(path(root, fund, selected.retrievedAt));
      if (!doc || doc.sha256 !== selected.sha256 || doc.retrievedAt !== selected.retrievedAt)
        throw Error("Prior session chart changed");
      rows.push(hoursFromChart(doc, fund, cutoff));
    } catch { invalid.push(fund); }
  }
  return { rows, invalid };
}

export async function verifyPriorHours(root: string, view: Pick<Snapshot, "cutoff" | "issuedAt" | "signals">) {
  const selected = view.signals.filter(s => s.id.startsWith(HOUR_PREFIX));
  const { rows } = await readPriorHours(root, view.cutoff);
  if (!isDeepStrictEqual(selected, priorHourSignals(rows, view.cutoff, view.issuedAt)))
    throw Error("Prior hours differ from their original five-day deliveries");
}

type ChartOptions = Parameters<typeof prepareMorningTape>[1];

// Only when the morning reader could make no chart requests because its
// separate reference close was missing. Caller holds the publication lock.
// Use its existing 5D slot and cooldown. Never substitute a price in the gap study.
export async function collectPriorCharts(root: string, options: ChartOptions) {
  return collectCharts(root,options,false);
}

// Manual staging of completed bars before the next premarket begins.
// It cannot authorize, enroll, or satisfy the separate 4 to 7 a.m. sample.
export async function collectCompletedCharts(root:string, options:ChartOptions) {
  return collectCharts(root,options,true);
}

async function collectCharts(root:string, options:ChartOptions, early:boolean) {
  const start = now(), w = priorHourWindow(start);
  const result: Partial<Record<RangeFund, "saved" | "stored" | "attempted" | "review" | "closed">> = {};
  if (!w) return result;
  const deadline = early ? new Date(Date.parse(w.expires)-330*60_000).toISOString() : w.expires;
  if (early ? (options.scheduled || start>=deadline) : start<w.earliest) return result;
  const access = await sentisenseCredential(account(root));
  if (!access.apiKey || (options.scheduled && access.access !== "configured")) return result;
  for (const directory of [join(root, ".consensus"), account(root), folder(root)]) {
    await durableDirectory(directory, 0o700);
    const s = await lstat(directory);
    if (!s.isDirectory() || (directory !== join(root, ".consensus") && (s.mode & 0o077)))
      throw Error("Private chart storage unavailable");
  }
  const receive = options.receive ?? sentisenseResponse;
  let calls = 0;
  for (const fund of RANGE_FUNDS) {
    let waitingForResponse = false;
    try {
      if (await readClosingChart(root, fund, start)) { result[fund] = "stored"; continue; }
      const attempt = join(folder(root), fund + "-" + w.session + "-attempt.json");
      if (await readResearchReceipt(attempt)) { result[fund] = "attempted"; if (early) break; continue; }
      if (calls || options.scheduled) await (options.pause ?? pause)(early || access.access === "temporary" ? 6900 : 2700);
      const startedAt = now();
      if (startedAt >= deadline || Date.now() - Date.parse(start) >= 180_000) { result[fund] = "closed"; break; }
      if (early) {
        const current = await sentisenseCredential(account(root));
        if (!current.apiKey || current.apiKey!==access.apiKey || current.access!==access.access) {
          result[fund]="closed"; break;
        }
      }
      await durableJSON(attempt, { session: w.session, startedAt }, true);
      const route = "stocks/chart?ticker=" + fund + "&timeframe=5D";
      calls++;
      waitingForResponse = true;
      const { body, retrievedAt, sha256, temporary, perMinute } = await receive(route, access.apiKey);
      // The chart CDN frequently omits the rate header, unlike analyst requests.
      // Missing headers can never upgrade the account or speed up a request.
      if (early && perMinute!==undefined &&
          (access.access==="temporary" ? temporary!==true || perMinute!==10 : temporary!==false || perMinute!==30))
        throw Error("Unexpected provider tier");
      waitingForResponse = false;
      const doc = { path: route, retrievedAt, sha256, base64: body.toString("base64") };
      const at = now();
      if (retrievedAt < startedAt || at >= deadline || hoursFromChart(doc, fund, at).session !== w.session)
        throw Error("Prior chart delivery outside sample");
      await durableJSON(path(root, fund, retrievedAt), doc, true);
      result[fund] = "saved";
    } catch { result[fund] = "review"; if (early && waitingForResponse) break; }
  }
  return result;
}
