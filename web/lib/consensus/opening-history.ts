/** Private proof of what survived each opening, including after a new issue.
 * Read existing witnesses and admissions only. Never query a quote, open a
 * label, reenroll an observation or let the latest issue replace a past one.
 */
import { lstat, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readClosingCheck, type ClosingCheck } from "./closing-checks.ts";
import { readSampleCheck, type SampleCheck } from "./marketparquet-session-status.ts";
import type { TrialImpact } from "./trial-price-impact.ts";
import type { DailyRuleBoard } from "./daily-rule-board.ts";
import { dailyPoint, dailyReleaseAfter, nextRuleTarget } from "./daily-rule-features.ts";
import { allFunds, ruleFunds, ruleInstrument, type RuleFund } from "./daily-rule-protocol.ts";
import { dailyRuleTrials, dailySourceSeal } from "./daily-rule-trials.ts";
import { availableExchangeSessions, exchangeSession, EXCHANGE_CALENDAR, REVIEWED_EXCHANGE_THROUGH } from "./exchange-calendar.ts";
import { digest, validateSnapshot } from "./history.ts";
import { publishedOpening } from "./opening-delivery.ts";
import { latestDailyEditions } from "./outcome-coverage-audit.ts";
import { EVALUATION_RELEASE_STATE, PUBLIC_OUTCOME_INDEX, validateOutcomeIndex } from "./outcome-ledger.ts";
import { previousIssueInWitnessedIndex } from "./preopen-receipt.ts";
import { newYorkDate } from "./time.ts";
import type { Family, HistoryEntry, Instrument, Snapshot } from "./types.ts";

type Status = "witnessed" | "settling" | "admitted";
export type OpeningEntry = { scope: Instrument; fund: RuleFund; family: Family; status: Status };
type Receipt = Awaited<ReturnType<typeof publishedOpening>>;
type Row = {
  session: string;
  edition: string | null;
  proof: Receipt["proof"] | "no_issue";
  observedAt: string | null;
  phase: "trading" | "closed";
  funds: { fund: RuleFund; settled: boolean; enrolled: number; admitted: number; settling: number }[];
  entries: OpeningEntry[];
  privateCheck?: ClosingCheck | "review";
  sampleCheck?: SampleCheck | "review";
};

export type OpeningHistory = (Row | { session: string; proof: "review" })[] | "review";
export type TrackedRules = DailyRuleBoard & { recentOpenings?: OpeningHistory; priceImpact?: TrialImpact | "review" };

function requireProof(ok: unknown): asserts ok {
  if (!ok) throw Error("Recheck the selected issue, public receipt and study records");
}

export function openingRow(session: string, asOf: string, edition: string | null, receipt: Receipt,
  settled: RuleFund[], entries: OpeningEntry[]): Row {
  const clock = exchangeSession(session);
  requireProof(clock && asOf >= clock.openAt && receipt.proof !== "invalid" &&
    (edition || receipt.proof === "missing") && (!entries.length || receipt.proof === "confirmed"));
  requireProof(new Date(asOf).toISOString() === asOf &&
    (edition || receipt.observedAt === null) &&
    (receipt.proof === "missing" ? receipt.observedAt === null :
      !!receipt.observedAt && new Date(receipt.observedAt).toISOString() === receipt.observedAt &&
      receipt.observedAt < clock.openAt && (newYorkDate(receipt.observedAt) === session) === (receipt.proof === "confirmed")));
  const phase = asOf < clock.closeAt ? "trading" : "closed";
  requireProof(!settled.length || (phase === "closed" && edition && new Set(settled).size === settled.length));
  const ids = new Set<string>();
  for (const entry of entries) {
    const id = [entry.family, entry.scope, entry.fund].join("/");
    requireProof(!ids.has(id) && allFunds.includes(entry.fund) &&
      (entry.scope === "MARKET" || entry.fund === entry.scope) &&
      (entry.status === "witnessed" || phase === "closed" &&
       (entry.status === "settling" || entry.status === "admitted" && settled.includes(entry.fund))));
    ids.add(id);
  }
  const funds = allFunds.map(fund => {
    const own = entries.filter(e => e.fund === fund);
    return { fund, settled: settled.includes(fund), enrolled: own.length,
      admitted: own.filter(e => e.status === "admitted").length, settling: own.filter(e => e.status === "settling").length };
  });
  requireProof(funds.filter(f => f.settled).length === settled.length);
  return { session, edition, proof: edition ? receipt.proof : "no_issue", observedAt: receipt.observedAt,
    phase, funds, entries };
}

// After the next cutoff, today's list of qualifying readings can be entirely
// different. Look up every registered rule and fund by the prior issue ID.
async function witnessedEntries(root: string, snapshot: Snapshot, session: string, asOf: string, board: DailyRuleBoard) {
  const rows: OpeningEntry[] = [];
  const seal = digest(snapshot);
  for (const { rule, study } of dailyRuleTrials) {
    for (const fund of ruleFunds(rule)) {
      const name = join(root, dirname(study.registrationPath), fund, "witnesses", snapshot.id + ".json");
      try { requireProof((await lstat(name)).isFile()); }
      catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT") continue;
        throw error;
      }
      const scope = ruleInstrument(rule, fund);
      const group = board.groups.find(g => g.rule === rule && g.scope === scope);
      const check = group?.checks.find(c => c.instrument === fund);
      requireProof(group && check?.registeredAt && check.stage !== "private_evidence_needs_review");
      const point = dailyPoint(snapshot, rule, scope, session);
      requireProof(point && dailyReleaseAfter(snapshot, point, check.registeredAt));
      const status = await study.intakeFor(root, fund, session, snapshot.id, dailySourceSeal(seal, point), asOf);
      requireProof(status !== "not_enrolled" && status !== "not_registered");
      rows.push({ fund, family: group.family, scope, status });
    }
  }
  return rows;
}

export async function recentOpenings(root: string, board: DailyRuleBoard, pending?: ReadonlySet<string>): Promise<OpeningHistory> {
  const { asOf } = board;
  const json = async (key: string) => JSON.parse(await readFile(join(root, key), "utf8"));
  const index = "public/consensus/index.json";
  const registered = board.groups.flatMap(g => g.checks.flatMap(c => c.registeredAt ? [c.registeredAt] : [])).sort()[0];
  requireProof(new Date(asOf).toISOString() === asOf && asOf <= new Date().toISOString() &&
    !board.groups.some(g => g.checks.some(c => c.stage === "private_evidence_needs_review")));
  if (!registered) return [];
  const state = await json(EVALUATION_RELEASE_STATE);
  const history: HistoryEntry[] = await json(index);
  const identities: unknown = await json(PUBLIC_OUTCOME_INDEX);
  validateOutcomeIndex(identities);
  requireProof(state.schemaVersion === 1 && state.status === "complete" &&
    state.hashes?.[PUBLIC_OUTCOME_INDEX] === digest(identities) && history.at(-1)?.id === board.edition);
  for (const [i, h] of history.entries()) {
    requireProof(new Date(h.issuedAt).toISOString() === h.issuedAt && h.id === h.issuedAt.replace(/[:.]/g, "-") &&
      h.issuedAt <= asOf && (!i || h.issuedAt > history[i - 1].issuedAt));
  }
  const days = availableExchangeSessions(EXCHANGE_CALENDAR.from, REVIEWED_EXCHANGE_THROUGH);
  const selected = latestDailyEditions(history, days);
  const sessions = days.filter(day => {
    const open = exchangeSession(day)!.openAt;
    return open > registered && open <= asOf;
  }).reverse().filter((day, i) => i < 3 || pending?.has(day));
  const rows: Exclude<OpeningHistory, string> = [];
  for (const session of sessions) {
    try {
      const item = selected.get(session);
      if (!item) {
        rows.push(openingRow(session, asOf, null, { proof: "missing", observedAt: null }, [], []));
        continue;
      }
      const bytes = await readFile(join(root, "public/consensus", item.id + ".json"));
      const snapshot = JSON.parse(bytes.toString("utf8")) as Snapshot;
      validateSnapshot(snapshot, "archive");
      requireProof(snapshot.id === item.id && snapshot.issuedAt === item.issuedAt &&
        nextRuleTarget(item.issuedAt) === session && snapshot.engineVersion === item.engineVersion &&
        digest(snapshot) === item.sha256);
      const receipt = await publishedOpening(root, item.id, session, asOf);
      if (receipt.proof === "confirmed" || receipt.proof === "earlier") {
        const seen = await previousIssueInWitnessedIndex(root, session, item.id, bytes, asOf, exchangeSession(session)!.openAt);
        requireProof(seen?.id === item.id);
      }
      const settled = identities.filter(id => id.snapshotId === item.id && id.horizon === "daily").map(id => {
        requireProof(id.engineVersion === item.engineVersion && id.instrument !== "MARKET");
        return id.instrument;
      });
      const entries = await witnessedEntries(root, snapshot, session, asOf, board);
      const row = openingRow(session, asOf, item.id, receipt, settled, entries);
      if (item.id === board.edition) {
        requireProof(board.target === session && board.enrolled === row.entries.length &&
          board.delivery?.accepted === row.entries.filter(entry => entry.status === "admitted").length);
      }
      // Older rows supply only the witness-to-price join. The recent view
      // alone needs the independent private checks and sample diagnostics.
      if (rows.length < 3 && row.phase === "closed" && row.observedAt) {
        const status = await readClosingCheck(root, session, item.id, row.observedAt, bytes, asOf);
        if (status) row.privateCheck = status;
        const sample = await readSampleCheck(root, session, item.id, bytes, asOf);
        if (sample) row.sampleCheck = sample;
      }
      rows.push(row);
    } catch {
      // Isolate the affected session. A broken original is never a zero.
      rows.push({ session, proof: "review" });
    }
  }
  requireProof(digest(state) === digest(await json(EVALUATION_RELEASE_STATE)) && digest(history) === digest(await json(index)));
  return rows;
}
