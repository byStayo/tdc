import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { verifyPublicationTree, digest } from "./history.ts";
import { assertCommittedReservations, readReservations } from "./learning-audit.ts";
import { verifyPreopenReceipt } from "./preopen-receipt.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { openingBalance, openingBalanceMethod, openingBalanceStart, balancePolicy,
  matchOpeningRecord, type OpeningBalance } from "./opening-balance.ts";
import type { Snapshot } from "./types.ts";
import type { PrivateScorecard } from "./close-scorecard.ts";

const now = () => new Date().toISOString();
const sha256 = (raw:Buffer) => createHash("sha256").update(raw).digest("hex");
type Evidence = {snapshots:Snapshot[]; reservations:Awaited<ReturnType<typeof readReservations>>};
type Status = "recorded" | "absent" | "ineligible" | "review";
export type BalanceView = { status:Exclude<Status,"recorded"> } |
  {status:"recorded"; session:string; edition:string; recordedAt:string; observedAt:string;
  funds:Omit<OpeningBalance["funds"][number],"cells">[]};

const owned = (s:{mode:number;uid:number}, mask:number) =>
  !(s.mode & mask) && (!process.getuid || s.uid === process.getuid());

async function receiptPath(root:string, session:string, id:string, create:boolean) {
  if (!/^\d{4}-\d\d-\d\d$/.test(session) || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(id))
    throw Error("Invalid morning record identity");
  const base = join(root,".consensus"), research = join(base,"private-research"), dir = join(research, openingBalanceMethod);
  for (const path of [base,research,dir]) {
    if (path === dir && create) await durableDirectory(path,0o700);
    const info = await lstat(path).catch(e => {
      if (!create && path === dir && e.code === "ENOENT") return null;
      throw e;
    });
    if (!info) return null;
    if (!info.isDirectory() || !owned(info,path === base ? 0o022 : 0o077)) throw Error("Unprotected morning record directory");
  }
  return join(dir,session+"-"+id+".json");
}

export function checkRecordingTime(record:OpeningBalance,created:number,modified:number,asOf:string) {
  const earliest = Date.parse(record.recordedAt), latest = Date.parse(record.openAt);
  if (![created,modified,earliest,latest,Date.parse(asOf)].every(Number.isFinite) ||
      Math.floor(created) < earliest || Math.floor(modified) < earliest ||
      Math.max(created,modified) >= latest || Math.floor(Math.max(created,modified)) > Date.parse(asOf))
    throw Error("Opening comparison was not saved before the bell");
}

async function verifyRecord(root:string, evidence:Evidence, edition:Snapshot, session:string,
  options:{write:true}|{write:false; asOf:string}):Promise<OpeningBalance|null> {
  const file = await receiptPath(root,session,edition.id,options.write);
  if (!file) return null;
  const prior = await readResearchReceipt<OpeningBalance>(file);
  if (!prior && !options.write) {
    // Distinguish a missing file from an invalid JSON null.
    if (await lstat(file).catch(e => {if (e.code === "ENOENT") return null; throw e;})) throw Error("Invalid morning receipt");
    return null;
  }
  const [plan,raw] = await Promise.all([readFile(join(root,"docs/OPENING_BALANCE.md")),
    readFile(join(root,"public/consensus",edition.id+".json"))]);
  if (sha256(plan) !== balancePolicy || digest(JSON.parse(raw.toString("utf8"))) !== digest(edition))
    throw Error("Changed morning policy or edition");
  const asOf = options.write ? now() : options.asOf;
  const { observedAt,archiveSha256 } = await verifyPreopenReceipt(root,session,edition.id,raw,asOf);
  const recordedAt = prior?.recordedAt ?? asOf;
  const expected = openingBalance({...evidence,session,edition,observedAt,archiveSha256,recordedAt,asOf});
  if (options.write && !prior) {
    if (now() >= expected.openAt) throw Error("Too late for a new opening comparison");
    await durableJSON(file,expected,true);
  }
  const stat = await lstat(file);
  if (!stat.isFile() || !owned(stat,0o077) || stat.nlink !== 1 ||
      (prior && !isDeepStrictEqual(prior,expected)) ||
      !isDeepStrictEqual(await readResearchReceipt(file),expected))
    throw Error("Opening record changed");
  checkRecordingTime(expected,stat.birthtimeMs,stat.mtimeMs,options.write ? now() : asOf);
  return expected;
}

// The only writer uses the publication lock from the live verifier. There is
// no supplied clock, backfill switch or alternate location for a forecast.
async function current(root:string, edition:string, session:string, write:boolean, asOf:string):Promise<BalanceView> {
  const clock = exchangeSession(session);
  if (session < openingBalanceStart || !clock || Date.parse(clock.closeAt)-Date.parse(clock.openAt) !== 390*60_000)
    return {status:"ineligible"};
  if (!rangeInstant(asOf)) throw Error("Invalid comparison clock");
  if (!write && !await receiptPath(root,session,edition,false)) return {status:"absent"};
  await assertCommittedReservations(root);
  const {snapshots,current} = await verifyPublicationTree(root);
  if (current.id !== edition) throw Error("Morning edition changed");
  if (newYorkDate(current.cutoff) !== session || newYorkDate(current.issuedAt) !== session) return {status:"ineligible"};
  const reservations = await readReservations(root);
  const result = await verifyRecord(root,{snapshots,reservations},current,session,write ? {write:true} : {write:false,asOf});
  if (!result) return {status:"absent"};
  return {status:"recorded",session,edition,recordedAt:result.recordedAt,observedAt:result.observedAt,
    funds:result.funds.map(({fund,call,issued,full}) => ({fund,call,issued,full}))};
}

export async function recordOpeningBalance(root:string, edition:string, session:string) {
  return current(root,edition,session,true,now());
}

export async function readOpeningBalance(root:string, edition:string, asOf:string) {
  return current(root,edition,edition.slice(0,10),false,asOf);
}

export async function checkedBalances(root:string, evidence:Evidence, report:PrivateScorecard) {
  const comparisons = [];
  for (const day of report.dates) {
    if (day.session < openingBalanceStart) continue;
    const edition = evidence.snapshots.find(s => s.id === day.edition);
    if (!edition) throw Error("Unrecognized closing edition");
    const record = await verifyRecord(root,evidence,edition,day.session,{write:false,asOf:report.asOf});
    comparisons.push({session:day.session, recordedAt:record?.recordedAt ?? null,
      rows:record ? matchOpeningRecord(record,day) : []});
  }
  return comparisons;
}
