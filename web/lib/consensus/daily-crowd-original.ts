import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gzipSync, gunzipSync } from "node:zlib";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { fomcEvents, type PublicDocument } from "./calendars.ts";
import { crowdDailyInput } from "./daily-crowd-point.ts";
import { dailyRuleWindow, nextRuleTarget } from "./daily-rule-features.ts";
import { FOMC_URL, isClock } from "./event-odds.ts";
import { replayEventOdds } from "./event-odds-source.ts";
import { digest } from "./history.ts";
import { NYFED_STOCK_OUTLOOK_ID, parseNyFedStockOutlook } from "./nyfed-stock-outlook.ts";
import { retailInput } from "./prospective-retail.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { RETAIL_AUCTION_ID } from "./treasury-retail.ts";
import { verifyRetailSource } from "./treasury-retail-source.ts";
import type { Instrument, Signal, Snapshot } from "./types.ts";

const limit = 2_000_000;
type Original = { sha256: string; gzip: string; retrievedAt: string; url: string };
type Calendar = Original & { version: 1 };
const calendarPath = (root: string, sha256: string, at: string) =>
  join(root, ".consensus/private-daily-crowd/fomc-v1", digest([sha256, at]) + ".json");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function unpack(doc: Original) {
  const bytes = gunzipSync(Buffer.from(doc.gzip, "base64"), { maxOutputLength: limit });
  if (!bytes.length || sha(bytes) !== doc.sha256) throw Error("Daily source original changed");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

async function calendarText(path: string, hash: string, at: string) {
  const original = await readResearchReceipt<Calendar>(path);
  if (!original || original.version !== 1 || original.url !== FOMC_URL ||
      original.sha256 !== hash || original.retrievedAt !== at)
    throw Error("Missing or mismatched FOMC calendar original for this acquisition");
  return unpack(original);
}

/** Persist only the calendar document already fetched for the edition. Another
 * Fed page, an earlier capture or a later refresh cannot establish this clock. */
export async function retainCrowdCalendar(root: string, url: string, doc: PublicDocument): Promise<void> {
  if (url !== FOMC_URL) return;
  const { text, sha256, retrievedAt } = doc;
  const bytes = Buffer.from(text);
  if (!bytes.length || bytes.length > limit || sha(bytes) !== sha256 || !isClock(retrievedAt) ||
      retrievedAt > new Date().toISOString() || !fomcEvents(text, retrievedAt).length)
    throw Error("Unverified FOMC calendar acquisition");
  const path = calendarPath(root, sha256, retrievedAt);
  const original: Calendar = { version: 1, url, sha256, retrievedAt, gzip: gzipSync(bytes).toString("base64") };
  await durableDirectory(dirname(path), 0o700);
  try { await durableJSON(path, original, true); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    await calendarText(path, sha256, retrievedAt);
  }
}

async function verifyMeeting(root: string, snapshot: Snapshot) {
  const { sha256, retrievedAt } = snapshot.signals.find(s => s.id === "fomc-calendar")!.source;
  const html = await calendarText(calendarPath(root, sha256!, retrievedAt), sha256!, retrievedAt);
  const issued = snapshot.catalysts.filter(c => c.id.startsWith("fomc-")).sort((a,b) => a.at.localeCompare(b.at));
  if (!isDeepStrictEqual(fomcEvents(html, retrievedAt), issued))
    throw Error("The FOMC schedule differs from its recorded official calendar");
}

async function verifySurvey(root: string, snapshot: Snapshot, signal: Signal, session: string, priorOpen: string) {
  // The daily trial enforces its own registration before the release date.
  // Also require the independently dated release to be later than the prior open.
  const { data } = await retailInput(root, signal, session, snapshot.cutoff, priorOpen);
  if (!data || data.observedThrough <= priorOpen || data.observedThrough > signal.source.retrievedAt ||
      data.availableAt > snapshot.cutoff)
    throw Error("Need both first SCE releases and the official release calendars for this opening");
  const change = signal.metrics[0].value, delta = data.candidate - data.control;
  // A tiny nonzero report cannot turn matching published levels into a vote.
  if (Math.sign(delta) !== Math.sign(change) || Math.abs(delta - change) > 2 * 100 * Number.EPSILON)
    throw Error("Reported SCE change differs from consecutive original levels");

  // Production retailInput verifies the levels. Also bind the stated change
  // to both the first release and any distinct, same-level published copy.
  for (const proof of data.proofs) {
    const receipt = await readResearchReceipt<{ release: Original }>(join(root, proof.file));
    if (!receipt || digest(receipt) !== proof.sha256) throw Error("SCE original changed during replay");
    if (receipt.release.url === signal.source.url &&
        parseNyFedStockOutlook(unpack(receipt.release), signal.source.releasedAt!).change !== change)
      throw Error("The SCE release does not state the as-issued monthly change");
  }
}

/** Verify only the signed sources for this candidate. The optional scope
 * keeps a same-day bond award independent of an equity survey and vice versa. */
export async function verifyCrowdDailyInput(
  root: string, family: "events" | "retail", snapshot: Snapshot, scope?: Instrument,
): Promise<void> {
  const target = nextRuleTarget(snapshot.issuedAt);
  const window = target && dailyRuleWindow(target);
  if (!window) throw Error("No eligible daily crowd window");
  const scopes: Instrument[] = scope !== undefined ? [scope] : family === "events" ? ["MARKET"] : ["MARKET","TLT"];
  let verified = false;
  for (const instrument of scopes) {
    const point = crowdDailyInput(family, snapshot, instrument, window.prior.session, window.target.openAt);
    if (!point) continue;
    const signal = snapshot.signals.find(s => s.id === point.anchor)!;
    if (family === "events") {
      await replayEventOdds(root, snapshot, signal);
      await verifyMeeting(root, snapshot);
    } else if (point.anchor === NYFED_STOCK_OUTLOOK_ID) {
      await verifySurvey(root, snapshot, signal, window.target.session, window.prior.openAt);
    } else if (point.anchor === RETAIL_AUCTION_ID) {
      await verifyRetailSource(root, snapshot.signals, snapshot.cutoff);
    } else throw Error("Unrecognized daily crowd source");
    verified = true;
  }
  if (!verified) throw Error("No eligible signed daily crowd evidence");
}
