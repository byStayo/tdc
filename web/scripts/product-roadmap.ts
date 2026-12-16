import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { asIssuedConsensus } from "../lib/consensus/as-issued.ts";
import {dailyRuleStatus} from "../lib/consensus/daily-rule-status.ts";
import { newYorkDate } from "../lib/consensus/time.ts";
import { FAMILIES } from "../lib/consensus/registry.ts";
import { directionalPanel, PANEL_VERSION } from "../lib/consensus/directional-panel.ts";
import { HORIZONS, INSTRUMENTS, type Consensus, type FamilyReading, type Snapshot, type SignalStatus } from "../lib/consensus/types.ts";
import { pendingDistributions } from "../lib/consensus/pending-distributions.ts";
import { pricePriorities } from "../lib/consensus/price-priority.ts";
import { checkedPriceGaps, priceDependencies } from "../lib/consensus/price-gaps.ts";
import type { PerformanceReport } from "../lib/consensus/performance-types.ts";
import type { connectionProductStatus } from "./connection-product-status.ts";

import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { issuedPriceChecks } from "../lib/consensus/issued-price-checks.ts";
import { nextPremarketOpen } from "../lib/consensus/tlt-premarket-signal.ts";
import type { SessionMonitor } from "../lib/consensus/session-monitor.ts";

// Previous releases may predate the session indicators. Keep the latest
// complete diagnostic for those only. Prefer actual issued readings thereafter.
export function issuedSessionCheck(snapshot: Snapshot, history: Snapshot[]): SessionMonitor | null {
  if (!history.some(issue => issue.issuedAt <= snapshot.issuedAt &&
    issue.signals.some(s => s.id.startsWith("mh-session-")))) return null;
  const funds = RANGE_FUNDS.map(fund => {
    const row = (kind: string) => snapshot.signals.find(s => s.id === "mh-session-" + kind + "-" + fund)?.metrics[0];
    const a = row("regular"), b = row("premarket");
    return { fund, regular: a ? { session: a.date, direction: a.value as -1|0|1 } : null,
      premarket: b ? { session: b.date, changePct: b.value, expiresAt: nextPremarketOpen(b.date) } : null };
  });
  return { checkedAt: snapshot.cutoff, funds };
}

type Product = Awaited<ReturnType<typeof connectionProductStatus>>;
type View = Omit<Consensus, "families"> & { families: (FamilyReading & { contributors: { signal: string; score: number }[] })[] };
type Reading = { id: string; status: SignalStatus; providerLabel: string | null };

export function familyStage(row: Pick<FamilyReading, "available" | "score">): "voting" | "context" | "missing" {
  if (row.score !== null) {
    if (!Number.isFinite(row.score) || !row.available) throw new Error("A family vote needs a current score");
    return "voting";
  }
  return row.available > 0 ? "context" : "missing";
}

// Compare the final issue on each publication date, using each issue's own cutoff.
// A quiet day contributes no point. A new rule version starts its own history.
export function editionDays(history: Snapshot[], current: Snapshot) {
  const dates = new Map<string, Snapshot>();
  for (const snapshot of history) {
    if (snapshot.engineVersion !== current.engineVersion || snapshot.issuedAt > current.issuedAt) continue;
    const day = newYorkDate(snapshot.issuedAt);
    if ((dates.get(day)?.issuedAt ?? "") < snapshot.issuedAt) dates.set(day, snapshot);
  }
  const result = [...dates.values()].sort((a,b) => a.issuedAt.localeCompare(b.issuedAt)).slice(-14);
  if (result.at(-1)?.id !== current.id) throw new Error("Roadmap is missing its current issue");
  return result;
}

export async function productRoadmap(root: string, snapshot: Snapshot, history: Snapshot[], readings: Reading[],
  views: View[], product: Product) {
  const series = editionDays(history, snapshot);
  const prior = history.filter(s => s.engineVersion === snapshot.engineVersion && s.issuedAt < snapshot.issuedAt)
    .sort((a,b) => a.issuedAt.localeCompare(b.issuedAt)).at(-1);
  const performance: PerformanceReport = JSON.parse(await readFile(join(root, "lib/consensus/performance.json"), "utf8"));
  const lookup = new Map(readings.map(row => [row.id, row]));
  if (lookup.size !== readings.length || lookup.size !== snapshot.signals.length ||
      new Set(snapshot.signals.map(s => s.id)).size !== lookup.size) throw new Error("Duplicate or missing roadmap input");
  if (performance.generatedAt !== product.asOf || performance.engineVersion !== snapshot.engineVersion ||
      views.length !== INSTRUMENTS.length * HORIZONS.length || new Set(views.map(v => v.instrument + v.horizon)).size !== views.length ||
      product.unaccounted !== 0 || product.targets !== product.settledRecords + product.future + product.due + product.calendarMissing)
    throw new Error("Roadmap evidence differs from the evaluated edition");
  const funds = INSTRUMENTS.filter(s => s !== "MARKET");
  const models = funds.flatMap(instrument => HORIZONS.map(horizon => {
    const rows = performance.learning.filter(row => row.instrument === instrument && row.horizon === horizon);
    if (rows.length !== 1 || !Number.isInteger(rows[0].samples) || rows[0].samples < 0 || rows[0].minimum < 1)
      throw new Error("Incomplete model progress for " + instrument + " " + horizon);
    const { samples, minimum, activeModelId } = rows[0];
    const due=product.priceDueByInstrument[instrument][horizon];
    const evidence=product.evidence.find(e=>e.instrument===instrument && e.horizon===horizon);
    if (!evidence || evidence.permitted<samples || evidence.elapsed-evidence.confirmed!==due)
      throw Error("Current model samples differ from the approved issue selection");
    return { ...evidence, samples, minimum, active: !!activeModelId, due };
  }));
  if (models.filter(m => m.active).length !== product.activeModels) throw new Error("Model registry changed during roadmap build");
  const priceGaps=checkedPriceGaps(performance.priceGaps,product.priceDueByInstrument,product.asOf);
  const priceNeeds=priceDependencies(priceGaps,performance.pending,history,product.asOf);
  return {
    sessionCheck: issuedSessionCheck(snapshot, history),
    priceChecks: issuedPriceChecks(snapshot),
    dailyRules: dailyRuleStatus(snapshot),
    directions: { version: PANEL_VERSION, instruments: INSTRUMENTS.map(instrument =>
      ({ instrument, rows: directionalPanel(snapshot, instrument) })) },
    previous: prior ? { id: prior.id, issued: prior.issuedAt } : null,
    edition: snapshot.id, issued: snapshot.issuedAt, cutoff: snapshot.cutoff, evaluated: product.asOf, engine: snapshot.engineVersion,
    dates: series.map(s => ({ id: s.id, issued: s.issuedAt })),
    distributions: pendingDistributions(history, performance.pending, snapshot.cutoff, product.asOf, product),
    priceGaps, priceNeeds, pricePriorities: priceNeeds?.length ? pricePriorities(priceNeeds) : null,
    models, sessions: product.sessions, noIssue: product.noIssue, targets: product.targets, settled: product.settledRecords, selected: product.selected, due: product.due,
    awaiting: product.future, calendarMissing: product.calendarMissing, completeDays: product.completeDailyCohorts,
    calls: product.calls, studies: product.forwardFamilies, studyScope: product.studyScope, reports: product.editorial, editions: product.editions,
    inputs: snapshot.signals.map(s => {
      const row = lookup.get(s.id);
      if (!row) throw new Error("Unknown roadmap input");
      return { id: s.id, family: s.family, title: s.title, instruments: s.instruments, status: row.status,
        observed: s.source.observedAt, provider: row.providerLabel,
        url: row.providerLabel && /^https:\/\//.test(s.source.url) ? s.source.url : null,
        retained: !!s.collectionNote };
    }),
    views: views.map(v => {
      const past = series.map(s => asIssuedConsensus(s, v.instrument, v.horizon));
      const priorView = prior && asIssuedConsensus(prior, v.instrument, v.horizon);
      const families = FAMILIES.map(({id, label}) => {
        const reading = v.families.find(f => f.id === id);
        if (!reading || reading.available !== snapshot.signals.filter(s =>
          lookup.get(s.id)?.status === "available" && s.family === id && s.instruments.includes(v.instrument)).length)
          throw new Error("Roadmap family count differs from its source inventory for " + id);
        const stages = past.map(day => {
          const row = day.families.find(f => f.id === id);
          if (!row) throw new Error("Historical family missing");
          return familyStage(row);
        });
        const stage = familyStage(reading);
        const archived = past.at(-1)!.families.find(f => f.id === id)!;
        if (reading.score !== archived.score || reading.expected !== archived.expected || reading.available !== archived.available ||
            new Set(reading.contributors.map(c => c.signal)).size !== reading.contributors.length ||
            reading.contributors.some(c => !Number.isFinite(c.score) || lookup.get(c.signal)?.status !== "available" ||
              !snapshot.signals.some(s => s.id === c.signal && s.family === id && s.instruments.includes(v.instrument))) ||
            stage !== stages.at(-1) || (stage === "voting") !== !!reading.contributors.length)
          throw new Error("Roadmap vote differs from the frozen consensus");
        const priorRow = priorView?.families.find(f => f.id === id);
        return { id, label, stage, stages, before: priorRow ? familyStage(priorRow) : null, score: reading.score, current: reading.available, expected: reading.expected,
          contributors: reading.contributors.map(c => c.signal) };
      });
      return { instrument: v.instrument, horizon: v.horizon, families, coverage: v.coverage, abstain: v.abstain,
        reasons: v.reasons, voting: families.filter(f => f.stage === "voting").length };
    }),
  };
}
export type Roadmap = Awaited<ReturnType<typeof productRoadmap>>;
