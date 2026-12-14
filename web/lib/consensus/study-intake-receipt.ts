import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import type { publisherSecondaryStudies } from "./secondary-studies.ts";
import { dailyRuleIds, type DailyRule } from "./daily-rule-protocol.ts";

// Diagnostics only. No labels, source data, error text or study identities can
// enter the core journal, the release manifest or the public archive here.
export type IntakeStudy = (typeof publisherSecondaryStudies)[number]["name"] | DailyRule | "all" | "core" | "morning-hour" | "target-revisions";
type Study = IntakeStudy;
const studies = {
  ...Object.fromEntries(dailyRuleIds.map(rule=>[rule,true])) as Record<DailyRule,true>,
  all: true, core: true, retail: true, premarket: true, "morning-hour": true, "target-revisions": true, "fund-flows": true, analysts: true,
  institutions: true, international: true, events: true, "inflation-odds": true,
  "option-pressure": true, technicals: true, options: true, news: true, earnings: true,
} satisfies Record<Study, true>;
const reasons = {
  no_source: "unavailable", not_registered: "unavailable", outside_scope: "unavailable",
  no_enrollment: "unavailable", superseded: "unavailable", ineligible_source: "unavailable",
  verification_failed: "failure", capture_failed: "failure", proof_missing: "failure",
  proof_mismatch: "failure", enrollment_failed: "failure", witness_missing: "failure",
  admission_failed: "failure", stage_failed: "failure", intake_failed: "failure",
  intake_window_closed: "failure",
} as const;
type Reason = keyof typeof reasons;
type Issue = { study: Study; reason: Reason; count: number };
export type StudyIntakeObserver = (result: Reason | "accepted") => void;
type Target = { phase: "preopen"; session: string; edition: string } | { phase: "settlement"; transaction: string };
type Phase = Target["phase"];
type RecordValue = {
  version: 1; phase: Phase; recordedAt: string; session: string | null; edition: string | null;
  transactionSha256: string | null; accepted: number; issues: Issue[];
};
type Head = { version: 1; phase: Phase; latest: string; lastPartial: string | null };
export type StudyIntakeSummary = {
  status: "missing" | "unverified" | "empty" | "complete" | "partial";
  recordedAt: string | null; session: string | null; edition: string | null;
  accepted: number; unavailable: number; failures: number; issues: Issue[]; lastPartialAt: string | null;
};

const maxBytes = 32 * 1024;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const checksum = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const exact = (v: object, keys: string) => !!v && typeof v === "object" && Object.keys(v).sort().join() === keys;
const instant = (v: string) => typeof v === "string" && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const invalid = (): never => { throw Error("Unverified private study intake receipt"); };
const absent = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
const empty = (status: "missing" | "unverified"): StudyIntakeSummary => ({
  status, recordedAt: null, session: null, edition: null, accepted: 0, unavailable: 0, failures: 0, issues: [], lastPartialAt: null,
});

function summarize(r: RecordValue, phase: Phase): StudyIntakeSummary {
  if (!exact(r, "accepted,edition,issues,phase,recordedAt,session,transactionSha256,version") ||
      r.version !== 1 || r.phase !== phase || !instant(r.recordedAt) || r.recordedAt > new Date().toISOString() ||
      !Number.isSafeInteger(r.accepted) || r.accepted < 0 || !Array.isArray(r.issues)) invalid();
  if (phase === "preopen") {
    if (r.transactionSha256 !== null || typeof r.session !== "string" || !instant(r.session + "T00:00:00.000Z") ||
        typeof r.edition !== "string" || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(r.edition) ||
        !instant(r.edition.replace(/T(\d\d)-(\d\d)-(\d\d)-/, "T$1:$2:$3."))) invalid();
  } else if (r.session !== null || r.edition !== null || !checksum(r.transactionSha256)) invalid();
  const seen = new Set<string>();
  let failures = 0, unavailable = 0;
  for (const issue of r.issues) {
    if (!exact(issue, "count,reason,study") || typeof issue.study !== "string" || !Object.hasOwn(studies, issue.study) ||
        typeof issue.reason !== "string" || !Object.hasOwn(reasons, issue.reason) ||
        !Number.isSafeInteger(issue.count) || issue.count <= 0) invalid();
    const key = issue.study + "/" + issue.reason;
    if (seen.has(key)) invalid();
    seen.add(key);
    if (reasons[issue.reason] === "failure") failures += issue.count;
    else unavailable += issue.count;
  }
  if (!Number.isSafeInteger(failures + unavailable + r.accepted)) invalid();
  return {
    status: failures ? "partial" : r.accepted ? "complete" : "empty", recordedAt: r.recordedAt, session: r.session,
    edition: r.edition, accepted: r.accepted, unavailable, failures, issues: r.issues, lastPartialAt: failures ? r.recordedAt : null,
  };
}

async function folder(root: string, create: boolean) {
  let path = root;
  for (const part of [".consensus", "private-study-intake", "v1"]) {
    path = join(path, part);
    if (create) await durableDirectory(path, 0o700);
    const stat = await lstat(path);
    if (!stat.isDirectory() || (part !== ".consensus" && (stat.mode & 0o077)) ||
        (process.getuid && stat.uid !== process.getuid())) invalid();
  }
  return path;
}

// A fixed number of bounded reads. Always verify the exact envelope and
// whitelist the payload before giving anything to the owner dashboard.
async function read<T>(file: string, expected?: string): Promise<T> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.mode & 0o077 || (process.getuid && info.uid !== process.getuid()) ||
        !info.size || info.size > maxBytes) invalid();
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== info.size) invalid();
    const text = bytes.toString("utf8", 0, bytesRead);
    const data = JSON.parse(text) as { value: T; sha256: string };
    if (!exact(data, "sha256,value") || hash(data.value) !== data.sha256 || (expected && data.sha256 !== expected) ||
        text !== JSON.stringify(data, null, 2) + "\n") invalid();
    return data.value;
  } finally { await handle.close(); }
}

async function latest(dir: string, phase: Phase) {
  let head: Head;
  try { head = await read<Head>(join(dir, phase + ".json")); }
  catch (error) { if (absent(error)) return null; throw error; }
  if (!exact(head, "lastPartial,latest,phase,version") || head.phase !== phase || head.version !== 1 ||
      !checksum(head.latest) || !(head.lastPartial === null || checksum(head.lastPartial))) invalid();
  const load = (id: string) => read<RecordValue>(join(dir, id + ".json"), id);
  const value = await load(head.latest);
  const summary = summarize(value, phase);
  if ((summary.status === "partial") !== (head.lastPartial === head.latest)) invalid();
  if (head.lastPartial && head.lastPartial !== head.latest) {
    const failure = summarize(await load(head.lastPartial), phase);
    if (failure.status !== "partial" || failure.recordedAt! > value.recordedAt) invalid();
    summary.lastPartialAt = failure.recordedAt;
  }
  return { head, summary, transactionSha256: value.transactionSha256 };
}

export async function readStudyIntakeReceipts(root: string) {
  async function inspect(phase: Phase) {
    let dir: string;
    try { dir = await folder(root, false); }
    catch (error) { return empty(absent(error) ? "missing" : "unverified"); }
    try { return (await latest(dir, phase))?.summary ?? empty("missing"); }
    catch { return empty("unverified"); }
  }
  return { preopen: await inspect("preopen"), settlement: await inspect("settlement") };
}

/** Call under the existing publication lock. Counts describe one attempt only.
 * The latest partial record survives successful later attempts. No diagnostic
 * may trigger an enrollment, read a label or interfere with the core release. */
export function studyIntake(target: Target) {
  const issues = new Map<string, Issue>();
  let accepted = 0;
  const observe = (study: Study): StudyIntakeObserver => result => {
    if (result === "accepted") { accepted++; return; }
    const key = study + "/" + result;
    const issue = issues.get(key) ?? { study, reason: result, count: 0 };
    issue.count++;
    issues.set(key, issue);
  };
  async function save(root: string, recoveryOnly = false): Promise<StudyIntakeSummary> {
    const phase = target.phase;
    try {
      const dir = await folder(root, true);
      const prior = await latest(dir, phase);
      const transactionSha256 = target.phase === "settlement" ? hash(target.transaction) : null;
      if (recoveryOnly && transactionSha256 && prior?.transactionSha256 === transactionSha256) return prior.summary;
      if (recoveryOnly) observe("all")("intake_window_closed");
      const value: RecordValue = {
        version: 1, phase, recordedAt: new Date().toISOString(),
        session: target.phase === "preopen" ? target.session : null,
        edition: target.phase === "preopen" ? target.edition : null,
        transactionSha256, accepted, issues: [...issues.values()],
      };
      const summary = summarize(value, phase);
      const id = hash(value);
      const file = join(dir, id + ".json");
      const envelope = { value, sha256: id };
      if (Buffer.byteLength(JSON.stringify(envelope, null, 2)) + 1 > maxBytes) invalid();
      try { await durableJSON(file, envelope, true); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      await read<RecordValue>(file, id);
      const head: Head = { version: 1, phase, latest: id, lastPartial: summary.failures ? id : prior?.head.lastPartial ?? null };
      await durableJSON(join(dir, phase + ".json"), { value: head, sha256: hash(head) });
      const saved = await latest(dir, phase);
      if (!saved || saved.head.latest !== id) return invalid();
      return saved.summary;
    } catch {
      console.error("Private study intake receipt unavailable.", phase);
      return empty("unverified");
    }
  }
  return { observe, save };
}
