import { isDeepStrictEqual } from "node:util";
import { type PanelRow, PANEL_VERSION } from "./directional-panel.ts";
import { openingPanel, openingPanelVersion } from "./opening-panel.ts";
import { ENGINE_VERSION, FAMILIES } from "./registry.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { ETF_SYMBOLS } from "./marketparquet.ts";
import { newYorkDate } from "./time.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { asIssuedOutcomeCall } from "./evaluation.ts";
import { permitsModelInputs } from "./model.ts";
import { familyTrainingPrefix } from "./prospective-family-outcomes.ts";
import type { EvaluationReservation } from "./learning-audit.ts";
import type { PrivateScorecard } from "./close-scorecard.ts";
import type { Snapshot } from "./types.ts";

export const openingBalanceMethod = "opening-balance-v1";
export const openingBalanceStart = "2026-12-16";
export const balancePolicy = "693944d252ff9e49eb9c781ec81ddcc8764527db941671fde5b76e53be80cd25";
type Cell = Pick<PanelRow, "id" | "kind" | "score" | "rule">;
type Result = "up" | "nonpositive" | "tie" | "missing";
type Day = PrivateScorecard["dates"][number];

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error("Private opening comparison withheld. " + reason);
}

function tally(cells: readonly Cell[], required: number) {
  const positive = cells.filter(c => c.score === 1).length;
  const negative = cells.filter(c => c.score === -1).length;
  const neutral = cells.filter(c => c.score === 0).length;
  const used = positive + negative + neutral;
  // No majority of a partial panel. Neutral observations are present but unsigned.
  const result: Result = !used || used !== required ? "missing" :
    positive === negative ? "tie" : positive > negative ? "up" : "nonpositive";
  return { positive, negative, neutral, used, result };
}

export function compareOpeningSigns(cells: readonly Cell[]) {
  check(cells.length === 15 && cells.length === FAMILIES.length && cells.every((c,i) =>
    c.id === FAMILIES[i].id && ["issued","observed","pending"].includes(c.kind) &&
    [null,-1,0,1].includes(c.score) && (c.score === null) === (c.kind === "pending") &&
    (c.id !== "social" || c.kind === "pending")), "Invalid family order, social input or sign.");
  const issued = cells.filter(c => c.kind === "issued");
  return { issued: tally(issued,issued.length), full: tally(cells.filter(c => c.id !== "social"),14) };
}

type Context = {
  edition: Snapshot;
  session: string;
  snapshots: readonly Snapshot[];
  reservations: readonly EvaluationReservation[];
  observedAt: string;
  archiveSha256: string;
  recordedAt: string;
  asOf: string;
};

export function openingBalance(input: Context) {
  const { edition, session, snapshots, reservations, observedAt, archiveSha256, recordedAt, asOf } = input;
  const clock = exchangeSession(session);
  check(clock && session >= openingBalanceStart && Date.parse(clock.closeAt) - Date.parse(clock.openAt) === 390*60_000 &&
    [edition.cutoff, edition.issuedAt, observedAt, recordedAt, asOf].every(rangeInstant) &&
    newYorkDate(edition.cutoff) === session && edition.cutoff <= edition.issuedAt && edition.issuedAt <= observedAt &&
    observedAt <= recordedAt && recordedAt < clock.openAt && recordedAt <= asOf, "Not a witnessed full session before the bell.");
  check(/^[a-f0-9]{64}$/.test(archiveSha256) && edition.origin === "prospective" && edition.engineVersion === ENGINE_VERSION &&
    edition.id === edition.issuedAt.replace(/[:.]/g,"-") && PANEL_VERSION === "daily-evidence-balance-v21" &&
    openingPanelVersion(session) === "daily-evidence-opening-v21", "Wrong archive or panel version.");
  check(snapshots.length > 0 && snapshots.every((s,i) => rangeInstant(s.issuedAt) && s.issuedAt <= asOf &&
    (i === 0 || snapshots[i-1].issuedAt < s.issuedAt)) &&
    isDeepStrictEqual(snapshots.findLast(s => s.issuedAt < clock.openAt),edition), "Edition was superseded.");
  const funds = ETF_SYMBOLS.map(fund => {
    check(permitsModelInputs(edition, fund, "daily") &&
      familyTrainingPrefix(snapshots, reservations, fund, edition.issuedAt, asOf) === "training_prefix",
      "Permissions or reservations for " + fund);
    const cells = openingPanel(edition, fund, clock.openAt).map(({ id, kind, score, rule }) => ({id,kind,score,rule}));
    const { call } = asIssuedOutcomeCall(edition, fund, "daily");
    return { fund, call, cells, ...compareOpeningSigns(cells) };
  });
  return { method: openingBalanceMethod, policy: balancePolicy, panel: openingPanelVersion(session), session,
    edition: edition.id, issuedAt: edition.issuedAt, observedAt, recordedAt, archiveSha256, openAt:clock.openAt, closeAt:clock.closeAt, funds };
}

export type OpeningBalance = ReturnType<typeof openingBalance>;
type Actual = Day["rows"][number]["actual"];

export function compareOutcome(full: Result, issued: Result, actual: Actual) {
  if (!actual || !["up","nonpositive"].includes(full) || !["up","nonpositive"].includes(issued)) return null;
  return { fullRight:(full === "up") === (actual === "up"),
    issuedRight:(issued === "up") === (actual === "up"), alwaysUpRight:actual === "up" };
}

// A later edition can supersede the morning issue. An absent seal cannot be
// recreated from the retrospective closing panel, even if all signs are known.
export function matchOpeningRecord(record: OpeningBalance, day: Day) {
  check(day.edition === record.edition && day.session === record.session && day.issuedAt === record.issuedAt &&
    day.openAt === record.openAt && day.closeAt === record.closeAt && day.observedAt === record.observedAt &&
    day.rows.length === record.funds.length && day.verified === day.rows.filter(s => s.actual !== null).length &&
    (!day.verified || (!!day.checkedAt && day.checkedAt >= day.closeAt)), "Closing comparison does not match morning identity.");
  return day.rows.map((row,i) => {
    const plan = record.funds[i];
    const cells = row.cells.map(({id,kind,score,rule}) => ({id,kind,score,rule}));
    const { issued, full } = compareOpeningSigns(cells);
    check(plan.fund === row.fund && plan.call === row.call && isDeepStrictEqual(plan.cells,cells) &&
      isDeepStrictEqual(issued,plan.issued) && isDeepStrictEqual(full,plan.full) &&
      row.balance.positive === full.positive && row.balance.negative === full.negative &&
      row.balance.neutral === full.neutral && row.balance.measured === full.used &&
      row.balance.pending === 15 - full.used && row.balance.net === (full.used ? full.positive - full.negative : null),
      "Opening signs changed for " + row.fund);
    return {fund:row.fund, issued:issued.result, full:full.result, measured:full.used,
      pair:compareOutcome(full.result,issued.result,row.actual)};
  });
}
