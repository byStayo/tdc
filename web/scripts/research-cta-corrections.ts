import { createHash } from "node:crypto";
import { correctionFile, privateBytes } from "../lib/consensus/cta-correction-source.ts";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { compareCtaUpdates, ctaPriorReportsForSession, CTA_REFERENCE_SYMBOLS } from "../lib/consensus/cta-reference.ts";
import { exchangeSession, EXCHANGE_CALENDAR } from "../lib/consensus/exchange-calendar.ts";
import { historicalResearchSession } from "../lib/consensus/research-session-calendar.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = resolve(root, ".consensus/private-cta-corrections");
const [day, ...args] = process.argv.slice(2);
const sameDayOnly = args[0] === "--same-day";
const remaining = sameDayOnly ? args.slice(1) : args;
const compareFinal = remaining[0] === "--compare-final";
const flags = compareFinal ? remaining.slice(1) : remaining;
const nportPath = flags[0] === "--nport-review" && flags.length === 2 && isAbsolute(flags[1]) ? flags[1] : null;
if (!day || (flags.length && !nportPath))
  throw new Error("Usage: consensus:research-cta-corrections -- SESSION [--same-day] [--compare-final] [--nport-review ABSOLUTE_FILE]");
const schedule = (date: string) => date < EXCHANGE_CALENDAR.from ? historicalResearchSession(date) : exchangeSession(date);
const bounds = schedule(day);
if (!bounds || Date.parse(bounds.closeAt) >= Date.now()) throw new Error("CTA correction review needs a completed session");
const next = sameDayOnly ? null : Array.from({ length: 9 }, (_, index) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + (index + 1) * 86_400_000).toISOString().slice(0, 10)).find(date => schedule(date));
if (!sameDayOnly && (!next || Date.parse(schedule(next)!.closeAt) >= Date.now()))
  throw new Error("The next-session correction file needs a completed reviewed session");

const unlock = await acquirePublicationLock(root, "private-cta-correction-review");
let failure: { error: unknown } | undefined;
try {
  await durableDirectory(directory, 0o700);
  const current = await correctionFile(directory, day, "CXE");
  const followup = next ? await correctionFile(directory, next, "PRIORDAY") : null;
  const nportBytes = nportPath ? await privateBytes(nportPath, 300_000) : null;
  if (nportPath && !nportBytes) throw new Error("Missing private N-PORT reference");
  const nport = nportBytes ? JSON.parse(nportBytes.toString("utf8")) : null;
  if (nport && (nport.purpose !== "private-month-end-close-reference" || nport.binding?.session !== day ||
      nport.binding.scheduledCloseAt !== bounds.closeAt || !Array.isArray(nport.closingReferences)))
    throw new Error("N-PORT reference differs from the reviewed correction session");
  const later = current.rows.filter(row => row.eventAt > bounds.closeAt);
  const following = ctaPriorReportsForSession(followup?.rows ?? [], bounds);
  const counts = CTA_REFERENCE_SYMBOLS.map(symbol => {
    const records = later.filter(row => row.symbol === symbol);
    const original = nport?.closingReferences.find((row: { instrument: string }) => row.instrument === symbol);
    if (nport && (!original || original.session !== day || !Number.isFinite(original.consensusClose)))
      throw new Error(`Missing regulatory closing reference for ${symbol}`);
    const matches = records.filter(row => row.lastVenue === "ARCA" && row.consolidatedLast === original?.consensusClose);
    return { symbol, postCloseUpdates: records.length,
      postCloseRegulatoryCloseMatches: nport ? matches.length : null,
      nextSessionReports: followup ? following.filter(row => row.symbol === symbol).length : null,
      nextSessionCoreTrades: followup ? following.filter(row => row.symbol === symbol && row.core).length : null };
  });
  let finalReview;
  if (compareFinal) {
    const { ctaReport } = await import("../lib/consensus/kibot-session-witnesses.ts");
    const main = resolve(root, ".consensus/private-kibot/sources", day);
    const fallback = resolve(root, ".consensus/private-trading-commodity/cta", day);
    const folder = await privateBytes(resolve(main, "cta.json"), 8192) ? main : fallback;
    const final = await ctaReport(folder, day, false, () => { throw new Error("Requires a retained CTA summary"); });
    finalReview = { sha256: final.sha256, capturedAt: final.capturedAt,
      counts: compareCtaUpdates(current, final, bounds) };
  }
  const summary = {
    session: day, nextReportDate: next ?? null, sameDayRecords: current.rows.length, postCloseRecords: later.length,
    priorDayRecords: followup ? following.length : null, counts, ...(finalReview && { finalReview }),
  };
  const id = `${day}-${next ?? "same-day"}-${current.sha256.slice(0, 12)}${nportBytes ? "-nport" : ""}${compareFinal ? "-final" : ""}`;
  const output = resolve(directory, `${id}.json`);
  const existing = await privateBytes(output, 2_000_000);
  // Keep previous receipts exactly reproducible. Large new reports are
  // retained as source files. Duplicating all their rows can exceed 2 MB.
  const compact = followup && (!existing || JSON.parse(existing.toString("utf8")).schemaVersion === 2);
  const receipt = { schemaVersion: compact ? 2 : 1, summary, schedule: bounds, current,
    followup: compact && followup ? { reportDate:followup.reportDate, kind:followup.kind,
      source:followup.source, sha256:followup.sha256, records:followup.rows.length } : followup,
    nportSha256: nportBytes ? createHash("sha256").update(nportBytes).digest("hex") : null };
  if (Buffer.byteLength(JSON.stringify(receipt,null,2)) >= 2_000_000) throw Error("CTA receipt exceeds bounded size");
  if (existing && JSON.stringify(JSON.parse(existing.toString("utf8"))) !== JSON.stringify(receipt))
    throw new Error("Stored CTA correction receipt differs from its inputs");
  if (!existing) await durableJSON(output, receipt, true);
  console.log(JSON.stringify(summary));
  if (following.some(row => row.auction) || finalReview?.counts.some(row => row.afterSummary || row.latestMatchesArca !== true) ||
      counts.some(row => (row.postCloseRegulatoryCloseMatches !== null &&
      (row.postCloseUpdates === 0 || row.postCloseRegulatoryCloseMatches !== row.postCloseUpdates)) ||
      (row.nextSessionCoreTrades ?? 0) > 0)) process.exitCode = 2;
} catch (error) {
  failure = { error };
  throw error;
} finally {
  await finishPublicationLock(unlock, failure);
}
