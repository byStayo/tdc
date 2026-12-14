import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sampleId } from "./analyst-holdings.ts";
import { analystId, EQUITY_FUNDS, validateEtfEvidence, type EquityFund } from "./etf-evidence.ts";
import { verifyEtfOriginals } from "./etf-evidence-source.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { digest, validateSnapshot } from "./history.ts";
import { verifyArchivedTarget } from "./holding-target-source.ts";
import { TARGET_ID, targetWindow, validateAnalystPanel } from "./issuer-analyst.ts";
import { readTargetSample } from "./issuer-analyst-source.ts";
import { verifyPreopenWithMorningConfirmation } from "./preopen-receipt.ts";
import { rangeInstant } from "./regular-session-range.ts";
import type { StudyPoint } from "./secondary-study.ts";
import type { StudyFund } from "./secondary-study-model.ts";
import { newYorkDate } from "./time.ts";
import type { HistoryEntry, Snapshot } from "./types.ts";

type Issued = Pick<Snapshot, "signals" | "issuedAt" | "cutoff">;
export const revisionId = (fund: EquityFund, session: string) => "revisions:" + fund + ":" + session;
export const targetId = (fund: EquityFund) => fund === "IWM" || fund === "DIA" ? sampleId(fund) : TARGET_ID;
const ratings = (s: Issued) => s.signals.filter(row => row.id.startsWith("etf-analyst-range-"));

export function revisionWindow(view: Issued, session: string) {
  const clock = exchangeSession(session);
  if (!clock || Date.parse(clock.closeAt) - Date.parse(clock.openAt) !== 390 * 60000 ||
      !rangeInstant(view.cutoff) || !rangeInstant(view.issuedAt) || newYorkDate(view.cutoff) !== session ||
      view.cutoff > view.issuedAt || view.issuedAt >= clock.openAt) return null;
  return targetWindow(view.cutoff);
}

// Issued readings and all original documents must pass before this can
// become a study input. An overlapping interval supplies zero control
// distance. It never supplies the direction of the candidate.
export function revisionComparison(view: Issued, fund: EquityFund, session: string) {
  const w = revisionWindow(view, session);
  if (!w || !EQUITY_FUNDS.includes(fund)) return null;
  const rows = ratings(view);
  const targets = view.signals.filter(s => s.id === targetId(fund));
  if (!rows.length || !targets.length) return null;
  validateEtfEvidence(rows, view.cutoff);
  validateAnalystPanel({ signals: targets, cutoff: view.cutoff });
  const rating = rows.find(row => row.id === analystId(fund))!;
  const target = targets[0];
  if (rows.length !== 4 || targets.length !== 1 || rating.series[0].date !== session ||
      target.series[0].date !== w.session || !target.instruments.includes(fund) ||
      target.source.observedAt! > target.source.retrievedAt || rating.source.observedAt! > rating.source.retrievedAt)
    throw Error("Dated target sample or rating interval differs from the issue");
  const observedThrough = [target.source.retrievedAt, rating.source.retrievedAt].sort().at(-1)!;
  const candidate = target.series[0].value, control = rating.series[0].value;
  return { target, prior: w.session, observedThrough, candidate, control, rating,
    sourceSeal: digest({ method: "revisions-v1", session, fund, cutoff: view.cutoff,
      issuedAt: view.issuedAt, window: w, target, ratings: EQUITY_FUNDS.map(f => rows.find(s => s.id === analystId(f))) }) };
}

async function readIssue(root: string, session: string, edition: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(edition)) throw Error("Unknown target study issue");
  const bytes = await readFile(join(root, "public/consensus", edition + ".json"));
  const witness = await verifyPreopenWithMorningConfirmation(root, session, edition, bytes, new Date().toISOString());
  const snapshot = JSON.parse(bytes.toString("utf8")) as Snapshot;
  validateSnapshot(snapshot, "archive");
  if (snapshot.id !== edition || snapshot.issuedAt > witness.observedAt || newYorkDate(witness.observedAt) !== session)
    throw Error("Unconfirmed target study issue");
  return { snapshot, recordedAt: witness.observedAt };
}

export async function verifyRevisionIssue(root: string, event: { session: string; edition: string; issuedAt: string; capturedAt: string },
  header: HistoryEntry) {
  const { snapshot, recordedAt } = await readIssue(root, event.session, event.edition);
  const { id, issuedAt, engineVersion } = snapshot;
  if (event.issuedAt !== issuedAt || event.capturedAt !== recordedAt ||
      !isDeepStrictEqual(header, { id, issuedAt, engineVersion, sha256: digest(snapshot) }))
    throw Error("Target study archive changed after public verification");
}

export function revisedAfterRegistration(sample: NonNullable<ReturnType<typeof revisionComparison>>, first: string, registeredAt: string) {
  if (!rangeInstant(first) || !rangeInstant(registeredAt) || first > sample.target.source.observedAt! ||
      newYorkDate(first) !== sample.prior) throw Error("Invalid analyst snapshot clock");
  return first > registeredAt && sample.rating.source.observedAt! > registeredAt;
}

export async function revisionPoints(root: string, session: string, edition: string, only: StudyFund | undefined,
  registeredAt: string, failed?: () => void): Promise<StudyPoint[]> {
  const { snapshot, recordedAt } = await readIssue(root, session, edition);
  const window = revisionWindow(snapshot, session);
  if (only === "TLT" || !window || window.session < newYorkDate(registeredAt)) return [];
  const checked = await reviewedRevisions(root, snapshot, session, registeredAt, only, failed);
  return checked.flatMap(({fresh, point}) => fresh ? [{ ...point, recordedAt }] : []);
}

export async function reviewedRevisions(root: string, snapshot: Issued, session: string, registeredAt: string,
  only?: StudyFund, failed?: (fund: EquityFund) => void) {
  const rows = ratings(snapshot);
  if (!rows.length) return [];
  await verifyEtfOriginals(root, rows, snapshot.cutoff);
  const result: { fresh: boolean; point: Omit<StudyPoint, "recordedAt">; date: string; companies: number }[] = [];
  let shared: Awaited<ReturnType<typeof readTargetSample>> | undefined;
  for (const fund of EQUITY_FUNDS) {
    if (only && fund !== only) continue;
    try {
      const sample = revisionComparison(snapshot, fund, session);
      if (!sample) continue;
      const { target, observedThrough, control, candidate, sourceSeal } = sample;
      let first: string;
      if (fund === "IWM" || fund === "DIA") {
        first = await verifyArchivedTarget(root, fund, target, snapshot.cutoff);
      } else {
        shared ??= await readTargetSample(root, snapshot.cutoff);
        if (!isDeepStrictEqual(shared.signal, target)) throw Error("Shared analyst targets differ from the originals");
        first = shared.firstObservedAt;
      }
      const fresh = revisedAfterRegistration(sample, first, registeredAt);
      result.push({ fresh, date: sample.prior, companies: 5 - target.metrics[3].value,
        point: { instrument: fund, eventId: revisionId(fund, session), issuedAt: snapshot.issuedAt,
          observedThrough, control, candidate, sourceSeal } });
    } catch (e) {
      if (only || !failed) throw e;
      failed(fund);
    }
  }
  return result;
}
