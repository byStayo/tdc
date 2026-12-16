/** Complete a specific private evaluation once its independent sources arrive.
 * No scheduled guest reads. No approvals, public prices or model admissions. */
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { closingAvailability, readyClosingFunds } from "./closing-availability.ts";
import { readClosingCheck, saveClosingCheck } from "./closing-checks.ts";
import { closingInputs, closingSources, stagedClosingFolder, readClosingTask } from "./closing-inputs.ts";
import { CTA_REFERENCE_SYMBOLS, ctaReferenceUrl } from "./cta-reference.ts";
import { evaluatePrivateAfterClose } from "./kibot-after-close.ts";
import { privateHourlyFund } from "./kibot-private-hours.ts";
import { ctaReport } from "./kibot-session-witnesses.ts";
import { ETF_SYMBOLS } from "./marketparquet.ts";

type Fund = typeof ETF_SYMBOLS[number];
const now = () => new Date().toISOString();
const pending = (verified: Fund[]) => ETF_SYMBOLS.filter(fund=>!verified.includes(fund));

export function independentRequests(day: string, fetcher: typeof fetch, signal: AbortSignal) {
  return (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const approved = input === ctaReferenceUrl(day) ||
      (url.origin === "https://getmarkethistory.com" &&
        (/^\/query\/v1\/(fee-rules|corporate-actions|bars\/stocks\/us\/(QQQ|TLT)\/1h)$/.test(url.pathname) ||
          /^\/api\/v1\/stocks\/us\/(QQQ|TLT)$/.test(url.pathname)));
    if (!approved || url.username || url.password || (init?.method ?? "GET") !== "GET" || init?.body)
      throw Error("Unexpected endpoint for a delayed price comparison");
    return fetcher(input,{...init,redirect:"error",signal:init?.signal ? AbortSignal.any([signal,init.signal]) : signal});
  };
}

async function checked(root: string, day: string, edition: string, observedAt: string, archive: Buffer) {
  const previous = await readClosingCheck(root,day,edition,observedAt,archive,now());
  if (previous === "review") throw Error("Existing private closing check requires review");
  return previous?.verified ?? [];
}

// Presence only suppresses a redundant delivery request. The ordinary
// offline evaluator must still verify the original files independently.
async function retainedControls(sources:string,day:string,missing:Fund[]) {
  const retained = new Set<Fund>();
  const controls: [string,readonly Fund[]][] = [
    ["cta.json", CTA_REFERENCE_SYMBOLS], ["QQQ-private-hours.json",["QQQ"]], ["TLT-private-hours.json",["TLT"]],
  ];
  for (const [name,funds] of controls) {
    const needed=funds.filter(f=>missing.includes(f));
    if (!needed.length) continue;
    try { await lstat(join(sources,day,name)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const fund of needed) retained.add(fund);
  }
  return retained;
}

export async function resumeClosingStudy(root: string, day: string, fetcher: typeof fetch = fetch,
  signal = AbortSignal.timeout(90_000)) {
  const {body, archive} = await closingInputs(root,day,false);
  const previous = await checked(root,day,body.edition,body.observedAt,archive);
  const before = {session:day,edition:body.edition,verified:previous,pending:pending(previous),added:0};
  if (!before.pending.length) return {...before,status:"verified"};
  const sources = closingSources(root);
  const retained = await retainedControls(sources,day,before.pending);
  const availability = await closingAvailability(day,(url,init)=>fetcher(url,{...init,
    signal:init?.signal ? AbortSignal.any([signal,init.signal]) : signal}),now(),[...previous,...retained]);
  const posted = readyClosingFunds(availability);
  const ready = before.pending.filter(f=>retained.has(f) || posted.has(f));
  const failures: Fund[] = [];
  const delayed = availability.nasdaq.filter(r=>r.status==="earlier_session").map(r=>r.fund);
  const unavailable = availability.nasdaq.filter(r=>r.status==="check_failed").map(r=>r.fund) as Fund[];
  if (availability.cta.status === "check_failed")
    unavailable.push(...CTA_REFERENCE_SYMBOLS.filter(f=>!previous.includes(f)));
  if (!ready.length) return {...before,status:unavailable.length ? "delivery_check_failed" : "awaiting_delivery",
    delayed,unavailable};
  const request = independentRequests(day,fetcher,signal);
  const cta = CTA_REFERENCE_SYMBOLS.filter(f=>ready.includes(f) && !retained.has(f));
  if (cta.length) {
    try { await ctaReport(join(sources,day),day,true,request); }
    catch { failures.push(...cta); }
  }
  for (const fund of ["QQQ","TLT"] as const) {
    if (!ready.includes(fund) || retained.has(fund)) continue;
    try { await privateHourlyFund(root,sources,fund,day,true,undefined,request); }
    catch { failures.push(fund); }
  }
  if (failures.length === ready.length)
    return {...before,status:"check_originals",failures,delayed,unavailable};
  // Reopen every retained proof. Only the ordinary evaluator can add ledger rows.
  // No guest, listing, issuer or price request is allowed in this second pass.
  const evaluation = await evaluatePrivateAfterClose(root,day,{sources,collect:false});
  if (evaluation.edition !== body.edition) throw Error("The pre-open edition changed during the check");
  const result = await saveClosingCheck(root,day,body.edition);
  for (const f of previous) if (!result.verified.includes(f)) throw Error("A verified private outcome disappeared");
  const remaining = pending(result.verified);
  const unmatched = ready.filter(f=>remaining.includes(f));
  return {session:day,edition:body.edition,verified:result.verified,pending:remaining,added:evaluation.added,
    status:!remaining.length ? "verified" : unmatched.length ? "check_originals" :
      unavailable.length ? "delivery_check_failed" : "awaiting_delivery",failures:unmatched,delayed,unavailable};
}

// Must be called under the daily preparation lock. Only an immutable,
// owner-started evaluation is eligible. Finished sessions use no provider.
export async function resumeRequestedChecks(root: string) {
  const dir = stagedClosingFolder(root);
  const info = await lstat(dir).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info) return {status:"no_requests",remaining:0};
  if (!info.isDirectory() || info.mode & 0o077 || (process.getuid && info.uid !== process.getuid()))
    throw Error("Private closing queue requires review");
  const dates: string[] = [], review: string[] = [];
  for (const file of (await readdir(dir)).sort()) {
    if (!/^\d{4}-\d\d-\d\d\.json$/.test(file)) throw Error("Unexpected private closing request");
    const day = file.slice(0,10);
    try {
      const task = await readClosingTask(root,day);
      if (!task) throw Error("No saved private closing request");
      const {edition,observedAt} = task.body;
      const bytes = await readFile(join(root,"public/consensus",edition+".json"));
      if (pending(await checked(root,day,edition,observedAt,bytes)).length) dates.push(day);
    } catch { review.push(day); }
  }
  const results = [];
  const deadline = AbortSignal.timeout(80_000);
  // Protect the morning publication from a delayed feed. Check the most recent
  // requested session and one earlier gap. Each day can also be resumed alone.
  for (const day of new Set([dates.at(-1), dates[0]])) {
    if (!day || deadline.aborted) break;
    try { results.push(await resumeClosingStudy(root,day,fetch,deadline)); }
    catch { review.push(day); }
  }
  const remaining = new Set([...dates,...review]).size - results.filter(r=>r.status==="verified").length;
  const blocked = review.length || results.some(r=>r.status==="check_originals" || r.status==="delivery_check_failed");
  return {status:blocked ? "review" : remaining ? "waiting" : "complete",remaining,review,results};
}
