import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { exchangeSession } from "./exchange-calendar.ts";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { digest, validateSnapshot } from "./history.ts";
import { morningWindow, TAPE_PREFIX, validateMorningTape } from "./morning-tape.ts";
import { replayMorningTape } from "./morning-tape-source.ts";
import { verifyPreopenWithMorningConfirmation } from "./preopen-receipt.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import type { StudyPoint } from "./secondary-study.ts";
import type { StudyFund } from "./secondary-study-model.ts";
import { newYorkDate } from "./time.ts";
import type { HistoryEntry, Snapshot } from "./types.ts";

type Tape = Parameters<typeof replayMorningTape>[0];
type References = Parameters<typeof replayMorningTape>[2];
type Interval = { timestamp: number; open: number; close: number; session: string };
type Header = Pick<Snapshot, "cutoff" | "issuedAt" | "signals">;
const minute = 60_000;
export const hourId = (fund: StudyFund, session: string) => "six-to-seven:" + fund + ":" + session;

export function hourWindow(view: Header, session: string, registeredAt: string) {
  const w = morningWindow(view.cutoff), clock = exchangeSession(session);
  if (!w || w.session !== session || !clock || !rangeInstant(registeredAt) || !rangeInstant(view.issuedAt) ||
    Date.parse(clock.closeAt) - Date.parse(clock.openAt) !== 390 * minute ||
    view.cutoff < w.earliest || view.issuedAt < view.cutoff || view.issuedAt >= w.opensAt) return null;
  const start = w.end - 60 * minute;
  if (Date.parse(registeredAt) >= start) return null;
  return { start, end: w.end };
}

// Call only after the existing reader has proved exact OHLC, dates, basis,
// ordering, the prior close and matching quiet periods in both resolutions.
// The comparison additionally needs trades in *each* 06:00–07:00 quarter.
export function hourComparison(receipt: Tape, references: References, view: Header, fund: StudyFund,
  session: string, registeredAt: string) {
  const window = hourWindow(view, session, registeredAt);
  if (!window) return null;
  validateMorningTape(view.signals, view.cutoff, view.issuedAt);
  const found = view.signals.filter(s => s.id === TAPE_PREFIX + fund);
  if (found.length !== 1) throw Error("Missing or duplicated morning evidence");
  const verified = replayMorningTape(receipt, fund, references, view.cutoff);
  if (!isDeepStrictEqual(found[0], verified)) throw Error("Morning evidence and public reading differ");
  const { start, end } = window;
  const sample = (key: "five" | "fifteen") => {
    const rows: Interval[] = JSON.parse(Buffer.from(receipt.packet[key].base64, "base64").toString("utf8"));
    return rows.filter(b => b.timestamp >= start && b.timestamp < end);
  };
  const small = sample("five"), wide = sample("fifteen");
  if (wide.length !== 4) return null;
  if (wide.some((b, i) => b.timestamp !== start + i * 15 * minute || b.session !== "pre") ||
    !small.length || small[0].open !== wide[0].open || small.at(-1)!.close !== wide[3].close)
    throw Error("Morning hour boundaries disagree");
  // The published gap uses percentage points to one decimal. The much
  // shorter continuation is rounded to whole basis points, including ties.
  const control = verified.metrics[0].value;
  const candidate = Number((10_000 * (wide[3].close / wide[0].open - 1)).toFixed(0)) || 0;
  if (!Number.isSafeInteger(candidate) || Math.abs(candidate) >= 10000) throw Error("Invalid morning move");
  return {
    instrument: fund, eventId: hourId(fund, session), issuedAt: view.issuedAt,
    observedThrough: verified.source.retrievedAt, control, candidate,
    sourceSeal: digest({
      version: 1, session, fund, cutoff: view.cutoff, issuedAt: view.issuedAt,
      tape: receipt.sha256, reference: receipt.packet.reference, signal: verified, control, candidate
    })
  };
}

async function archive(root: string, session: string, edition: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(edition)) throw Error("Invalid morning edition");
  const bytes = await readFile(join(root, "public/consensus", edition + ".json"));
  const witness = await verifyPreopenWithMorningConfirmation(root, session, edition, bytes, new Date().toISOString());
  const snapshot = JSON.parse(bytes.toString("utf8")) as Snapshot;
  validateSnapshot(snapshot, "archive");
  if (snapshot.id !== edition || snapshot.issuedAt > witness.observedAt || newYorkDate(witness.observedAt) !== session)
    throw Error("Missing verified morning publication");
  return { snapshot, recordedAt: witness.observedAt };
}

export async function verifyHourIssue(root: string, event: { session: string; edition: string; issuedAt: string; capturedAt: string },
  header: HistoryEntry) {
  const { snapshot, recordedAt } = await archive(root, event.session, event.edition);
  const { id, issuedAt, engineVersion } = snapshot;
  if (event.issuedAt !== issuedAt || event.capturedAt !== recordedAt ||
    !isDeepStrictEqual(header, { id, issuedAt, engineVersion, sha256: digest(snapshot) }))
    throw Error("Morning archive changed after verification");
}

export async function morningHourPoints(root: string, session: string, edition: string, only: StudyFund | undefined,
  registeredAt: string, failed?: () => void): Promise<StudyPoint[]> {
  const { snapshot, recordedAt } = await archive(root, session, edition);
  if (!hourWindow(snapshot, session, registeredAt)) return [];
  const funds: StudyFund[] = only ? [only] : ["SPY", "QQQ", "IWM", "DIA", "TLT"];
  const points: StudyPoint[] = [];
  let refs: References | undefined;
  for (const fund of funds) {
    if (!snapshot.signals.some(row => row.id === TAPE_PREFIX + fund)) continue;
    try {
      const receipt = await readResearchReceipt<Tape>(join(root, ".consensus/private-sentisense/morning-tape-v1", session + "-" + fund + ".json"));
      if (!receipt) throw Error("Missing original morning comparison");
      refs ??= await readVerifiedPrivateRegularDaily(root, snapshot.cutoff);
      const row = hourComparison(receipt, refs, snapshot, fund, session, registeredAt);
      if (row) points.push({ ...row, recordedAt });
    } catch (err) {
      if (!failed || only) throw err;
      failed();
    }
  }
  return points;
}
