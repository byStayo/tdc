import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { collectFreeRegularDaily, readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { morningWindow, tapeFund, TAPE_PREFIX, validateMorningTape } from "./morning-tape.ts";
import { measureMorningBars, regularSessionFromChart } from "./morning-tape-bars.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { recognizeKeptAccess, sentisenseCredential, sentisenseResponse } from "./sentisense.ts";
import { newYorkDate } from "./time.ts";
import type { Signal, Snapshot } from "./types.ts";

const schema = "sentisense-0400-0700-v1" as const;
const path = (fund: RangeFund, period: "1D" | "5D") => "stocks/chart?ticker=" + fund + "&timeframe=" + period;
const account = (root: string) => join(root, ".consensus", "private-sentisense");
const directory = (root: string) => join(account(root), "morning-tape-v1");
const controls = (root: string) => join(account(root), "intraday-review");
const file = (root: string, session: string, fund: RangeFund) => join(directory(root), session + "-" + fund + ".json");
const hash = (d: string | Buffer) => createHash("sha256").update(d).digest("hex");
const now = () => new Date().toISOString();
type Doc = { path: string; retrievedAt: string; sha256: string; base64: string };
type Packet = { schema: typeof schema; session: string; fund: RangeFund; reference: string; five: Doc; fifteen: Doc };
type Receipt = { packet: Packet; sha256: string };
type Refs = Awaited<ReturnType<typeof readVerifiedPrivateRegularDaily>>;
type Options = { scheduled: boolean; receive?: typeof sentisenseResponse; pause?: (n: number) => Promise<void> };
const minute = 60000;
const signature = (p: Packet) => hash(JSON.stringify(p));
const exact = (value: object, fields: string[]) => Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k));

function decode(doc: Doc, route: string, earliest: string, at: string) {
  if (!exact(doc, ["path", "retrievedAt", "sha256", "base64"]) || doc.path !== route || !rangeInstant(doc.retrievedAt) ||
    doc.retrievedAt < earliest || doc.retrievedAt > at || typeof doc.base64 !== "string" || doc.base64.length > 300_000)
    throw Error("Invalid intraday delivery");
  const body = Buffer.from(doc.base64, "base64");
  if (!body.length || hash(body) !== doc.sha256 || body.toString("base64") !== doc.base64) throw Error("Altered intraday delivery");
  const bars = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(body));
  if (!Array.isArray(bars) || bars.some(r => !r || r.timestamp > Date.parse(doc.retrievedAt)))
    throw Error("Future or missing intraday bars");
  return bars;
}

// The five-day delivery can establish a *previous* regular day even when
// no current-session chart has arrived. Keep these contracts independent.
export type ChartDocument = Doc;
export function decodeFiveDay(doc: ChartDocument, fund: RangeFund, earliest: string, cutoff: string) {
  return decode(doc, path(fund, "5D"), earliest, cutoff);
}

export function replayMorningTape(r: Receipt, fund: RangeFund, references: Refs, cutoff: string) {
  const w = morningWindow(cutoff), p = r.packet;
  const reference = references.find(ref => ref.fund === fund);
  const bar = reference?.bars.at(-1);
  if (!w || cutoff >= w.opensAt || !exact(r, ["packet", "sha256"]) ||
    !exact(p, ["schema", "session", "fund", "reference", "five", "fifteen"]) || p.schema !== schema ||
    p.fund !== fund || p.session !== w.session || r.sha256 !== signature(p) ||
    !bar || !reference || reference.receiptSha256 !== p.reference ||
    !rangeInstant(reference.retrievedAt) || reference.retrievedAt > p.five.retrievedAt ||
    Date.parse(p.fifteen.retrievedAt) - Date.parse(p.five.retrievedAt) > minute)
    throw Error("Invalid early trading receipt");
  const a = decode(p.five, path(fund, "1D"), w.earliest, cutoff);
  const b = decode(p.fifteen, path(fund, "5D"), p.five.retrievedAt, cutoff);
  const values = measureMorningBars(w.session, a, b, bar);
  return tapeFund(fund, values, p.fifteen.retrievedAt, r.sha256, cutoff);
}

async function privateFolder(root: string, create: boolean, target = directory(root)) {
  for (const name of [join(root, ".consensus"), account(root), target]) {
    if (create) await durableDirectory(name, 0o700);
    try {
      const s = await lstat(name);
      if (!s.isDirectory() || (name !== join(root, ".consensus") && (s.mode & 0o077) !== 0))
        throw Error("Unsafe early trading directory");
    } catch (e) {
      if (!create && (e as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw e;
    }
  }
  return true;
}

// Treat a damaged fund as unavailable without losing valid peers. A missing
// published observation still fails when the locked publisher compares all rows.
export async function readMorningTape(root: string, cutoff: string) {
  const w = morningWindow(cutoff), funds: Signal[] = [], invalid: RangeFund[] = [];
  if (!w || cutoff < w.earliest || cutoff >= w.opensAt || !await privateFolder(root, false))
    return { funds, invalid };
  let references: Refs | undefined;
  for (const fund of RANGE_FUNDS) {
    try {
      const r = await readResearchReceipt<Receipt>(file(root, w.session, fund));
      if (!r) continue;
      references ??= await readVerifiedPrivateRegularDaily(root, cutoff);
      funds.push(replayMorningTape(r, fund, references, cutoff));
    } catch { invalid.push(fund); }
  }
  return { funds, invalid };
}

export async function verifyMorningTape(root: string, snapshot: Pick<Snapshot, "cutoff" | "issuedAt" | "signals">) {
  const { cutoff, issuedAt, signals } = snapshot;
  validateMorningTape(signals, cutoff, issuedAt);
  const published = signals.filter(s => s.id.startsWith(TAPE_PREFIX) && s.id !== TAPE_PREFIX + "MARKET");
  if (!published.length) return;
  const { funds } = await readMorningTape(root, cutoff);
  if (!isDeepStrictEqual(funds, published)) throw Error("Pre-open readings differ from the charts and previous closes");
}

type State = "ready" | "stored" | "source_review" | "waiting" | "transport" | "time" | "access" | "prior_close" | "retry_later" | "attempts_used";
type Attempt = { session: string; fund: RangeFund; startedAt: string; attempt: number };
const stateSummary = (session: string, states: Partial<Record<RangeFund, State>>) => {
  const ready = Object.values(states).filter(s => s === "ready" || s === "stored").length;
  return { status: ready === 5 ? "verified" : ready ? "partial" : "pending", session, ready, states };
};

// Called with the publication lock. A scheduled collection may only use the
// existing confirmed account. A manual free check can use its temporary tier.
export async function prepareMorningTape(root: string, { scheduled, receive = sentisenseResponse, pause = wait }: Options) {
  const start = now(), w = morningWindow(start);
  const states: Partial<Record<RangeFund, State>> = {};
  if (!w || start < w.earliest || start >= w.opensAt)
    return { status: "outside_window", session: newYorkDate(start), ready: 0, states };
  const { session } = w;
  const stored = await readMorningTape(root, start);
  for (const row of stored.funds) states[row.instruments[0] as RangeFund] = "stored";
  for (const id of stored.invalid) states[id] = "source_review";
  const missing = RANGE_FUNDS.filter(f => !states[f]);
  const finish = (reason: State) => {
    for (const fund of missing) states[fund] ??= reason;
    return stateSummary(session, states);
  };
  if (!missing.length) return stateSummary(session, states);
  const access = await sentisenseCredential(account(root));
  if (!access.apiKey || (scheduled && access.access !== "configured")) return finish("access");
  await privateFolder(root, true);
  let references: Refs;
  try {
    // Scheduled mode follows the ordinary daily capture. Manual mode can
    // run earlier and obtain the same immutable keyless receipt if missing.
    if (!scheduled) await collectFreeRegularDaily(root);
    references = await readVerifiedPrivateRegularDaily(root, now());
  } catch { return finish("prior_close"); }
  const verifiedAccess: boolean[] = [];
  let pairConfirmed = false;
  let requests = 0;
  const cadence = access.access === "temporary" ? 6900 : 2700;
  const inTime = () => now() < w.opensAt && Date.now() - Date.parse(start) < 180_000;
  async function request(route: string): Promise<Doc> {
    if (requests++ || scheduled) await pause(cadence);
    if (!inTime()) throw Error("Premarket clock closed");
    const { body, sha256, retrievedAt, temporary, perMinute } = await receive(route, access.apiKey);
    if (temporary !== false || perMinute !== 30) pairConfirmed = false;
    return { path: route, sha256, retrievedAt, base64: body.toString("base64") };
  }
  for (const fund of missing) {
    if (!inTime()) return finish("time");
    const ref = references.find(r => r.fund === fund)!;
    try {
      // Bound retries across repeat preparations. Never refresh a sealed pair.
      const prefix = join(directory(root), session + "-" + fund + "-attempt-");
      const first = await readResearchReceipt<Attempt>(prefix + "1.json");
      const second = await readResearchReceipt<Attempt>(prefix + "2.json");
      if (second) { states[fund] = "attempts_used"; continue; }
      if (first && (first.session !== session || first.fund !== fund || first.attempt !== 1 ||
        !rangeInstant(first.startedAt) || newYorkDate(first.startedAt) !== session ||
        Date.now() - Date.parse(first.startedAt) < 15 * minute)) {
        states[fund] = "retry_later"; continue;
      }
      const attempt = first ? 2 : 1;
      await durableJSON(prefix + attempt + ".json", { session, fund, startedAt: now(), attempt }, true);
      let five: Doc, fifteen: Doc;
      try {
        pairConfirmed = true;
        five = await request(path(fund, "1D"));
        fifteen = await request(path(fund, "5D"));
      } catch { states[fund] = inTime() ? "transport" : "time"; continue; }
      const packet: Packet = { schema, session, fund, reference: ref.receiptSha256, five, fifteen };
      const receipt = { packet, sha256: signature(packet) };
      const at = now();
      if (at >= w.opensAt) return finish("time");
      const short = decode(five, path(fund, "1D"), w.earliest, at);
      const long = decode(fifteen, path(fund, "5D"), five.retrievedAt, at);
      // The completed-day comparison is optional and never changes this morning’s status.
      await keepClosingChart(root, fund, fifteen, at).catch(() => undefined);
      if (![short, long].every(rows => rows.some(r => r?.session === "pre" && r.timestamp >= w.start && r.timestamp < w.end))) {
        states[fund] = "waiting"; continue;
      }
      replayMorningTape(receipt, fund, references, at);
      if (!inTime()) return finish("time");
      await durableJSON(file(root, session, fund), receipt, true);
      states[fund] = "ready";
      verifiedAccess.push(!pairConfirmed);
    } catch { states[fund] = "source_review"; }
  }
  // An owner can keep the key after the daily directory check. Use only a
  // complete new five-fund capture, never cached charts or a partial retry.
  if (access.access === "temporary" && verifiedAccess.length === RANGE_FUNDS.length) {
    await recognizeKeptAccess(account(root), access.apiKey, verifiedAccess);
  }
  return stateSummary(session, states);
}

const controlFile = (root: string, fund: RangeFund, utcDate: string) =>
  join(controls(root), fund + "-5D-" + utcDate + ".json");

export function closingChart(doc: ChartDocument, fund: RangeFund, cutoff: string) {
  const session = priorRegularDay(cutoff);
  const end = exchangeSession(session)!.closeAt;
  const earliest = new Date(Date.parse(end) + 20 * minute).toISOString();
  const chart = decodeFiveDay(doc, fund, earliest, cutoff);
  const result = regularSessionFromChart(chart, newYorkDate(doc.retrievedAt), session);
  return { session, fund, retrievedAt: doc.retrievedAt, sha256: doc.sha256, ...result };
}

// Pick by retrieval date before looking at any price. A conflict never
// triggers a search for a more favorable control. Times in filenames are UTC.
export async function readClosingChart(root: string, fund: RangeFund, cutoff: string) {
  if (!await privateFolder(root, false, controls(root))) return null;
  const session = priorRegularDay(cutoff);
  const earliest = Date.parse(exchangeSession(session)!.closeAt) + 20 * minute;
  for (let stamp = Date.parse(session); stamp <= Date.parse(cutoff); stamp += 86_400_000) {
    const date = new Date(stamp).toISOString().slice(0, 10);
    const doc = await readResearchReceipt<ChartDocument>(controlFile(root, fund, date));
    if (!doc) continue;
    if (!rangeInstant(doc.retrievedAt) || !doc.retrievedAt.startsWith(date + "T"))
      throw Error("Misdated price control");
    if (Date.parse(doc.retrievedAt) < earliest || doc.retrievedAt > cutoff) continue;
    return closingChart(doc, fund, cutoff);
  }
  return null;
}

async function keepClosingChart(root: string, fund: RangeFund, doc: Doc, cutoff: string) {
  if (await readClosingChart(root, fund, cutoff)) return;
  closingChart(doc, fund, cutoff);
  await privateFolder(root, true, controls(root));
  await durableJSON(controlFile(root, fund, doc.retrievedAt.slice(0, 10)), doc, true);
}

/** Manual fallback when the regular session is complete but morning
 * collection did not run. At most one attempt for each completed TLT day. */
export async function collectTltControl(root: string, receive = sentisenseResponse) {
  const at = now(), fund = "TLT";
  const existing = await readClosingChart(root, fund, at);
  if (existing) return "stored";
  const session = priorRegularDay(at);
  const close = exchangeSession(session)!.closeAt;
  if (Date.parse(close) - Date.parse(exchangeSession(session)!.openAt) !== 390 * minute)
    return "short_session";
  const access = await sentisenseCredential(account(root));
  if (!access.apiKey) return "access";
  await privateFolder(root, true, controls(root));
  const attempt = join(controls(root), "TLT-" + session + "-attempt.json");
  if (await readResearchReceipt(attempt)) return "attempted";
  await durableJSON(attempt, { session, startedAt: at }, true);
  const route = path(fund, "5D");
  const { body, sha256, retrievedAt } = await receive(route, access.apiKey);
  const cutoff = now();
  if (retrievedAt < at || priorRegularDay(cutoff) !== session) throw Error("Control crossed a session");
  await keepClosingChart(root, fund, { path: route, sha256, retrievedAt, base64: body.toString("base64") }, cutoff);
  return "stored";
}
