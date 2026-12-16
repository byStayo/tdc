import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { omissionReplay } from "./direction-omission.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { outcomeKey } from "./evaluation.ts";
import { digest, verifyPublicationTree } from "./history.ts";
import { readReservations, type EvaluationReservation } from "./learning-audit.ts";
import { permitsModelInputs } from "./model.ts";
import { readOutcomeClockSlots } from "./outcome-clock-slots.ts";
import { EVALUATION_RELEASE_STATE, PUBLIC_OUTCOME_INDEX, validateOutcomeIndex } from "./outcome-ledger.ts";
import { familyTrainingPrefix, prospectiveSelection, readApprovedLabels } from "./prospective-family-outcomes.ts";
import { ENGINE_VERSION, FAMILIES } from "./registry.ts";
import { INSTRUMENTS, type Family, type Instrument, type Snapshot } from "./types.ts";

const funds = INSTRUMENTS.filter(fund => fund !== "MARKET");
const selectionPath = "public/consensus/outcome-selection.json";
const instant = (s: string) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
type Score = { id: Family; score: number | null };
type Panel = (snapshot: Snapshot, instrument: Instrument, entryAt: string) => readonly Score[];
type Identities = Parameters<typeof prospectiveSelection>[1];
type Selection = Parameters<typeof prospectiveSelection>[2];
type Request = Parameters<typeof readApprovedLabels>[1][number];
type Evidence = {
  snapshots: Snapshot[];
  index: Identities;
  selection: Selection;
  reservations: EvaluationReservation[];
  asOf: string;
  clocks: readonly string[] | null;
  readLabels: (requests: Request[]) => ReturnType<typeof readApprovedLabels>;
};

function freezeScores(rows: readonly Score[]) {
  const scores = new Map(rows.map(r => [r.id, r.score]));
  if (scores.get("social") !== null || rows.length !== FAMILIES.length || FAMILIES.some(({ id }) =>
    !scores.has(id) || ![null, -1, 0, 1].includes(scores.get(id)!)))
    throw Error("Expected one discrete directional score or abstention for every family");
  return scores;
}

/** Retrospective descriptions on the protected training prefix. Repeated information may
 * occur on several dates and multiple funds can share a date. No fitting or promotion. */
export async function evaluateDirectionalPanel(evidence: Evidence, panel: Panel) {
  const { snapshots, index, selection, reservations, asOf, clocks, readLabels } = evidence;
  const { bySession, slots } = prospectiveSelection(snapshots, index, selection, asOf);
  if (clocks && (clocks.length !== index.length || !clocks.every(instant)))
    throw Error("Panel availability clocks differ from the verified index");
  const archive = new Map(snapshots.map(s => [s.id, s]));
  const excluded: Record<string, number> = {};
  function exclude(reason: string) { excluded[reason] = (excluded[reason] ?? 0) + 1; }
  const matched = new Map<number, { request: Request; scores: ReturnType<typeof freezeScores> }>();
  for (const [session, edition] of bySession) {
    const clock = exchangeSession(session)!;
    const snapshot = archive.get(edition.id)!;
    if (!instant(snapshot.cutoff) || snapshot.cutoff > snapshot.issuedAt || snapshot.issuedAt >= clock.openAt)
      throw Error("Panel snapshot is outside its pre-open decision window");
    for (const instrument of funds) {
      if (asOf <= clock.closeAt) { exclude("awaiting_close"); continue; }
      if (Date.parse(clock.closeAt) - Date.parse(clock.openAt) !== 390 * 60_000) { exclude("short_session"); continue; }
      if (snapshot.engineVersion !== ENGINE_VERSION) { exclude("prior_engine"); continue; }
      if (!permitsModelInputs(snapshot, instrument, "daily")) { exclude("input_rights"); continue; }
      const slot = slots.get(outcomeKey({ snapshotId: edition.id, instrument, horizon: "daily" }));
      if (slot === undefined) { exclude("waiting_for_settlement"); continue; }
      const knownAt = clocks?.[slot];
      if (!knownAt || knownAt >= asOf) { exclude("awaiting_verified_label_clock"); continue; }
      if (knownAt < clock.closeAt) throw Error("Settlement receipt predates close");
      const proof = familyTrainingPrefix(snapshots, reservations, instrument, snapshot.issuedAt, knownAt);
      if (proof !== "training_prefix") { exclude(proof); continue; }
      // Freeze all scores from this one edition before requesting any outcome.
      const scores = freezeScores(panel(snapshot, instrument, clock.openAt));
      if (matched.has(slot)) throw Error("Duplicate authorized daily slot");
      matched.set(slot, { request: { slot, identity: index[slot], issuedAt: snapshot.issuedAt, ...clock }, scores });
    }
  }
  const requests = [...matched.values()].map(m => m.request);
  const labels: Awaited<ReturnType<typeof readApprovedLabels>> = requests.length ? await readLabels(requests) : new Map();
  if (labels.size !== matched.size) throw Error("Incomplete panel settlement response");
  const counts = funds.flatMap(instrument => FAMILIES.map(({ id: family }) =>
    ({ instrument, family, paired: 0, neutral: 0, abstained: 0, directional: 0, correct: 0, baseline: 0 })));
  const combined = funds.map(instrument => ({ instrument, paired: 0, neutral: 0, abstained: 0, directional: 0, correct: 0, baseline: 0 }));
  function record(row: typeof combined[number], score: number | null, up: number) {
    if (score === null) { row.abstained++; return; }
    row.paired++;
    if (!score) { row.neutral++; return; }
    row.directional++;
    row.correct += Number((score > 0) === Boolean(up));
    row.baseline += up;
  }
  const omission = omissionReplay();
  let approvedFundSessions = 0;
  for (const [slot, { request, scores }] of matched) {
    const result = labels.get(slot);
    if (!result) throw Error("Missing verified settlement decision");
    if (result.status !== "paired") { exclude(result.status); continue; }
    if (result.up !== 0 && result.up !== 1) throw Error("Invalid verified outcome class");
    approvedFundSessions++;
    omission.observe(request.session,request.identity.instrument,scores,result.up);
    for (const row of counts) {
      if (row.instrument !== request.identity.instrument) continue;
      record(row,scores.get(row.family)!,result.up);
    }
    const values = [...scores.values()].filter((v): v is number => v !== null);
    record(combined.find(r => r.instrument === request.identity.instrument)!,
      values.length ? values.reduce((a,b) => a + b, 0) : null, result.up);
  }
  const metrics = <T extends typeof combined[number]>({ baseline, ...row }: T) => ({
    ...row,
    accuracy: row.directional ? row.correct / row.directional : null,
    alwaysUpAccuracy: row.directional ? baseline / row.directional : null,
    edgeVsAlwaysUp: row.directional ? (row.correct - baseline) / row.directional : null,
  });
  const rows = counts.map(metrics);
  return {
    combined: combined.map(metrics), omission: omission.report(),
    scope: "private_retrospective_training_prefix", horizon: "daily", engineVersion: ENGINE_VERSION, asOf,
    labelConvention: "Positive return versus nonpositive return. Accuracy and always-up use identical nonzero calls.",
    editions: snapshots.length, selectedSessions: bySession.size, approvedFundSessions,
    reservations: reservations.length, excluded, rows,
  };
}

async function requireStableInputs(root: string) {
  // An in-progress journal can contain unapproved labels. Do not parse it.
  const pending = await lstat(resolve(root, ".consensus/evaluation-transaction.json")).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (pending) throw Error("Pending production evaluation");
  const json = async (path: string) => JSON.parse(await readFile(resolve(root, path), "utf8"));
  const [state, index, selection, history, reservations] = await Promise.all([
    json(EVALUATION_RELEASE_STATE), json(PUBLIC_OUTCOME_INDEX), json(selectionPath),
    json("public/consensus/index.json"), readReservations(root),
  ]);
  validateOutcomeIndex(index);
  if (state.status !== "complete" || state.hashes[PUBLIC_OUTCOME_INDEX] !== digest(index) ||
      state.hashes[selectionPath] !== digest(selection)) throw Error("Settlement release metadata changed");
  return { state, index, selection, history, reservations };
}

/** Owner-only, offline. No caller-selected cutoff, feature override, price download, or ledger write. */
export async function auditDirectionalPanel(root: string) {
  const { openingPanel, openingPanelVersion } = await import("./opening-panel.ts");
  const { familyMonitor } = await import("./family-monitor.ts");
  const before = await requireStableInputs(root);
  const { state, index, selection, history, reservations } = before;
  const publication = await verifyPublicationTree(root);
  if (digest(publication.history) !== digest(history)) throw Error("Publication changed during panel setup");
  const transaction = state.outcomeLedgerTransactionId;
  const clocks = await readOutcomeClockSlots(root, index, transaction);
  const asOf = new Date().toISOString();
  const assertStable = async () => {
    if (digest(await requireStableInputs(root)) !== digest(before))
      throw Error("A publication, settlement or holdout changed during panel evaluation");
  };
  const report = await evaluateDirectionalPanel({
    snapshots: publication.snapshots, index, selection, reservations, clocks, asOf,
    readLabels: async requests => {
      await assertStable();
      return readApprovedLabels(root, requests, index, transaction, asOf);
    },
  }, openingPanel);
  await assertStable();
  return { ...report, panelVersion: openingPanelVersion(publication.current.cutoff.slice(0,10)), edition: publication.current.id, settlementTransaction: state.transactionId,
    monitor: familyMonitor(publication.current, report.rows) };
}
