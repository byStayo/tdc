/** A one-session, private evaluation. It can start before the independent
 * consolidated checks arrive. A native pair never supplies its own control. */
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { EXCHANGE_CALENDAR, exchangeSession, trailingExchangeSessions } from "./exchange-calendar.ts";
import { digest, verifyPublicationTree } from "./history.ts";
import { isFullKibotSession } from "./kibot.ts";
import { splitCapture } from "./kibot-private-hours.ts";
import { kibotPostCloseIssuerActions, nativeCapture, needsPrivateHours } from "./kibot-session-witnesses.ts";
import { ETF_SYMBOLS } from "./marketparquet.ts";
import { dailySessionOutcomes } from "./outcome-coverage-audit.ts";
import { verifyPreopenReceipt } from "./preopen-receipt.ts";
import { SourceMissingError } from "./source-failure.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

type Fund = typeof ETF_SYMBOLS[number];
type Body = {
  method: string; session: string; edition: string; archiveSha256: string;
  observedAt: string; checkedAt: string; funds: {fund: Fund; cash: boolean; inputs: string}[];
};
const method = "five-fund-private-closing-inputs-v1";
const now = () => new Date().toISOString();
const folder = (root: string) => join(root,".consensus","private-kibot");
export const stagedClosingFolder = (root: string) => join(folder(root),"pending-controls");
export const closingSources = (root: string) => join(folder(root),"sources");

function closed(day: string, at: string) {
  const clock = exchangeSession(day);
  if (!rangeInstant(at) || at > now() || !clock || !isFullKibotSession(clock.openAt,clock.closeAt) || clock.closeAt >= at)
    throw Error("Private inputs require a completed full exchange session");
  return clock;
}

async function privateDir(path: string, create: boolean) {
  if (create) await durableDirectory(path,0o700);
  const info = await lstat(path);
  if (!info.isDirectory() || info.mode & 0o077 || (process.getuid && info.uid !== process.getuid()))
    throw Error("Private closing input directory changed");
}

type MissingBar = { fund: Fund; day: string; basis: "as-traded" | "split-only" };
class UnpostedBar extends Error {
  readonly bar: MissingBar;
  constructor(bar: MissingBar) {
    super("No completed daily bar for " + bar.fund);
    this.bar = bar;
  }
}
export class PendingClosingInputs extends Error {
  readonly matched: Fund[];
  readonly pending: MissingBar[];
  constructor(matched: Fund[], pending: MissingBar[]) {
    super("The requested daily bars are not all available yet");
    this.name = "PendingClosingInputs";
    this.matched = matched;
    this.pending = pending;
  }
}

function barFailure(error: unknown, bar: MissingBar, collect: boolean): never {
  // Only the parser's explicit empty period from an otherwise successful
  // request is deferrable. A 404 also uses SourceMissingError, without
  // this nested parser cause. Never retry a damaged or absent saved file.
  if (collect && error instanceof SourceMissingError && error.cause instanceof SourceMissingError &&
      error.cause.message === "The provider returned no completed sessions")
    throw new UnpostedBar(bar);
  throw error;
}

export async function captureClosingPair(directory: string, symbol: Fund, day: string, collect: boolean,
  asOf?: string, request: typeof fetch = fetch) {
  if (!ETF_SYMBOLS.includes(symbol)) throw Error("Unknown closing fund");
  const clock = closed(day,asOf ?? now());
  await privateDir(directory,collect);
  // A malformed prior receipt never authorizes requesting another copy.
  for (const suffix of ["-kibot.json","-kibot-split.json"]) {
    const info = await lstat(join(directory,symbol+suffix)).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (info) {
      const original = await readResearchReceipt(join(directory,symbol+suffix));
      if (!original || typeof original !== "object" || Array.isArray(original)) throw Error("Invalid original closing file");
    }
  }
  const raw = await nativeCapture(directory,symbol,day,collect,request)
    .catch(error => barFailure(error,{fund:symbol,day,basis:"as-traded"},collect));
  const split = await splitCapture(directory,symbol,day,collect,request)
    .catch(error => barFailure(error,{fund:symbol,day,basis:"split-only"},collect));
  const ceiling = asOf ?? now();
  if (![raw,split].every(v => rangeInstant(v.stamp.capturedAt) && v.stamp.capturedAt > clock.closeAt &&
        v.stamp.capturedAt <= ceiling && v.bar.session === day && v.bar.openAt === clock.openAt &&
        v.bar.closeAt === clock.closeAt && v.bar.open > 0 && v.bar.close > 0) ||
      raw.bar.open !== split.bar.open || raw.bar.close !== split.bar.close)
    throw Error("Private as-traded and split controls disagree or arrived outside the session window");
  return {day,raw:raw.stamp,split:split.stamp,close:raw.bar.close};
}

async function inputsFor(root:string, fund: Fund, day: string, collect: boolean, at?:string) {
  const dir = join(closingSources(root),day);
  const pair = await captureClosingPair(dir,fund,day,collect,at);
  const issuer = await kibotPostCloseIssuerActions(root,dir,fund,day,undefined,collect,{from: EXCHANGE_CALENDAR.from});
  const cash = issuer.targetExDates[0];
  if (!rangeInstant(issuer.capturedAt) || issuer.capturedAt > (at ?? now()) ||
      !issuer.cashHistory?.length || issuer.targetExDates.length > 1 ||
      (cash && (!Number.isFinite(cash.amount) || cash.amount <= 0 || cash.session !== day)))
    throw Error("Unverified issuer cash history for this close");
  let previous;
  if (cash) {
    const prior = trailingExchangeSessions(EXCHANGE_CALENDAR.from,day).at(-2);
    if (!prior) throw Error("Missing preceding ex-date boundary");
    previous = await captureClosingPair(join(closingSources(root),prior),fund,prior,collect,at);
    if (cash.amount >= previous.close) throw Error("Cash distribution inconsistent with prior close");
  }
  return {fund,cash:!!cash,inputs:digest({pair,issuer,previous:previous ?? null})};
}

export async function verifyClosingIdentity(root: string, day: string, at: string) {
  if (!rangeInstant(at) || at > now() || !needsPrivateHours("TLT",day) || !needsPrivateHours("QQQ",day))
    throw Error("Unrecognized closing check date");
  closed(day,at);
  const {snapshots,current} = await verifyPublicationTree(root);
  const target = dailySessionOutcomes(snapshots,[],day,current.engineVersion,{asOf:at,ledgerObservedAt:at});
  const edition = target.edition;
  if (!edition) throw Error("Missing preceding issued edition");
  const archive = await readFile(join(root,"public/consensus",edition+".json"));
  const {observedAt,archiveSha256} = await verifyPreopenReceipt(root,day,edition,archive,at);
  return {edition,archive,archiveSha256,observedAt};
}

export async function readClosingTask(root: string, day: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw Error("Invalid closing request date");
  const path = join(stagedClosingFolder(root),day+".json");
  const saved = await readResearchReceipt<{body:Body; sha256:string}>(path);
  if (saved === null) {
    try { await lstat(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    throw Error("Invalid prior native study record");
  }
  const {body} = saved;
  if (!rangeInstant(body.checkedAt) || body.checkedAt > now() || !rangeInstant(body.observedAt) ||
      saved.sha256 !== digest(body) || body.method !== method || body.session !== day ||
      !needsPrivateHours("TLT",day) || !needsPrivateHours("QQQ",day) || body.observedAt >= closed(day,body.checkedAt).openAt ||
      !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(body.edition) ||
      !/^[a-f0-9]{64}$/.test(body.archiveSha256) || body.funds?.length !== ETF_SYMBOLS.length ||
      ETF_SYMBOLS.some((f,i)=>body.funds[i].fund!==f || typeof body.funds[i].cash !== "boolean" ||
        !/^[a-f0-9]{64}$/.test(body.funds[i].inputs))) throw Error("Invalid private closing study");
  return saved;
}

// Caller holds the existing publication lock. This is the only path allowed
// to start the dated evaluation. Ordinary weekday work only resumes it.
export async function closingInputs(root: string, day: string, capture: boolean) {
  const {archive,...pin} = await verifyClosingIdentity(root,day,now());
  const dir = stagedClosingFolder(root);
  for (const path of [folder(root),dir,closingSources(root)]) await privateDir(path,capture);
  const path = join(dir,day+".json");
  const saved = await readClosingTask(root,day);
  if (!saved && !capture) throw Error("No private closing study was requested for this day");
  if (saved && (saved.body.edition !== pin.edition || saved.body.observedAt !== pin.observedAt ||
      saved.body.archiveSha256 !== pin.archiveSha256))
    throw Error("Private closing check is inconsistent with the witnessed issue");
  const funds: Body["funds"] = [];
  const pending: MissingBar[] = [];
  for (const fund of ETF_SYMBOLS) {
    try { funds.push(await inputsFor(root,fund,day,!saved && capture,saved?.body.checkedAt)); }
    catch (error) {
      if (capture && !saved && error instanceof UnpostedBar && error.bar.fund === fund)
        pending.push(error.bar);
      else throw Error("Check " + fund + " as-traded, split-only and issuer originals for " + day);
    }
  }
  // Individual immutable receipts survive a delayed fund. Neither a dated
  // task nor a settlement is issued until every input passes together.
  if (pending.length) throw new PendingClosingInputs(funds.map(row => row.fund),pending);
  const body: Body = {method,session:day,...pin,checkedAt:saved?.body.checkedAt ?? now(),funds};
  const proof = {body,sha256:digest(body)};
  if (saved && saved.sha256 !== proof.sha256) throw Error("The saved closing inputs changed");
  if (!saved) await durableJSON(path,proof,true);
  return {body,archive,sha256:proof.sha256};
}
