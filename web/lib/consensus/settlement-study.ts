import { extendedResearchSession, extendedResearchSessions } from "./extended-research-calendar.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { digest } from "./history.ts";

export const SETTLEMENT_INPUTS = "37ed9dfe895c3efdf0553dfbae3112833d47b6bda135c461ea12a594a9a2a9f0";
export const SETTLEMENT_METHOD = "sec-settlement-median-v1";
export const SETTLEMENT_SPEC = "80772a6aa35a0a40545718d06f1e8d7bda695cb9baf2689cde51a5ac8124f0fd";
export const SETTLEMENT_THROUGH = "2026-11-02";
export type SettlementPeriod = {
  key: string; sha256: string; source: string; retrievedAt: string; lastModified: string;
  memberDate: string; nominal: string; availableEstimate: string; records: number; dates: string[];
  funds: Record<RangeFund, { shares: number[]; median: number }>;
};
type Five = Record<RangeFund, number>;
const five = (f: (fund: RangeFund) => number) => Object.fromEntries(RANGE_FUNDS.map(fund => [fund, f(fund)])) as Five;
const elapsed = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;
const trading = extendedResearchSessions("2021-01-01", SETTLEMENT_THROUGH);
const full = trading.filter(d => {
  const s = extendedResearchSession(d)!;
  return Date.parse(s.closeAt) - Date.parse(s.openAt) === 390 * 60000;
});

export function settlementMovement(last: SettlementPeriod, prev: SettlementPeriod) {
  return five(f => Math.sign(prev.funds[f].median - last.funds[f].median));
}

export function settlementInputs(periods: SettlementPeriod[]) {
  if (periods.length !== 139 || periods.some((p, i) => {
    const key = String(2021 + Math.floor(i / 24)) + String(1 + Math.floor(i % 24 / 2)).padStart(2, "0") + (i % 2 ? "b" : "a");
    return p.key !== key || p.dates.length < 7 || p.availableEstimate < p.nominal ||
      !/^[a-f\d]{64}$/.test(p.sha256) || RANGE_FUNDS.some(f => !Number.isFinite(p.funds[f].median));
  })) throw Error("Expected consecutive verified SEC files and the first October guard period");
  const candidates = periods.slice(1, -1).map((p, i) => {
    const prev = periods[i], release = [p.availableEstimate, prev.availableEstimate].sort()[1];
    const session = full.find(d => d > release);
    const why: string[] = [];
    if (!session) why.push("after-boundary");
    else {
      if (elapsed(p.dates.at(-1)!, session) > 45) why.push("older-than-45-days");
      if (periods.slice(i + 2).some(n => n.availableEstimate < session)) why.push("superseded");
    }
    return { key: p.key, session, release, why, movement: settlementMovement(p, prev) };
  });
  const entries: { key: string; session: string; release: string; prior: string; movement: Five }[] = []; const excluded = [];
  for (const c of candidates) {
    if (c.session && candidates.some(d => c !== d && d.session === c.session)) c.why.push("same-entry");
    if (!c.session || c.why.length) excluded.push({ key: c.key, session: c.session ?? null, reasons: c.why });
    else entries.push({ key: c.key, session: c.session, release: c.release, prior: trading[trading.indexOf(c.session) - 1], movement: c.movement });
  }
  if (entries.some((c, i) => !c.prior || c.session <= c.release || (i > 0 && c.session <= entries[i - 1].session)))
    throw Error("Settlement cohorts out of order");
  const sources = periods.map(p => ({
    key: p.key, original: p.sha256, modified: p.lastModified, estimate: p.availableEstimate,
    member: p.memberDate, values: digest([p.dates, p.funds])
  }));
  return { method: SETTLEMENT_METHOD, spec: SETTLEMENT_SPEC, sources, entries, excluded };
}

export type SettlementInputs = ReturnType<typeof settlementInputs>;
export type DailyPrices = { session: string; open: number; close: number }[];
type MatchedDay = { key: string; session: string; movement: Five; prior: Five; outcome: Five };
export function pairSettlement(inputs: SettlementInputs, cohorts: { fund: RangeFund; prices: DailyPrices }[]) {
  const prices = new Map(cohorts.map(c => [c.fund, new Map(c.prices.map(p => [p.session, p]))]));
  if (prices.size !== 5 || cohorts.length !== 5 || cohorts.some(c => c.prices.length !== prices.get(c.fund)?.size))
    throw Error("Duplicate private outcome or missing fund");
  const missing: string[] = [];
  const matched: MatchedDay[] = [];
  for (const c of inputs.entries) {
    const sign = (f: RangeFund, d: string) => {
      const p = prices.get(f)?.get(d);
      if (!p || ![p.open, p.close].every(n => n > 0 && Number.isFinite(n))) {
        missing.push(f + " " + d);
        return NaN;
      }
      return Math.sign(p.close - p.open);
    };
    const prior = five(f => sign(f, c.prior)), outcome = five(f => Number(sign(f, c.session) > 0));
    matched.push({ key: c.key, session: c.session, movement: c.movement, prior, outcome });
  }
  if (missing.length) throw Error("Unmatched settlement outcomes or controls (" + missing.length + ") " + missing.join(", "));
  return matched;
}

const controls = ["coin", "up", "prior"] as const;
const scopes = [...RANGE_FUNDS, "equal" as const];

export function screenSettlement(matched: MatchedDay[]) {
  if (!matched.length || matched.some(({ session, prior, outcome, movement }, i) =>
    !full.includes(session) || (i && session <= matched[i - 1].session) || RANGE_FUNDS.some(f =>
      ![-1, 0, 1].includes(prior[f]) || ![-1, 0, 1].includes(movement[f]) || ![0, 1].includes(outcome[f]))))
    throw Error("Expected complete ordered private matched dates");
  // Integer loss units avoid floating point sign errors on exact ties. 0.55=11/20.
  const scored = matched.map(day => RANGE_FUNDS.map(f => {
    const y = day.outcome[f], s = day.movement[f];
    const loss = (sign: number) => (10 + sign - y * 20) ** 2;
    return {
      calls: Number(s !== 0), hits: Number(s !== 0 && Number(s > 0) === y), loss: loss(s),
      gains: [0, 1, day.prior[f]].map(sign => loss(sign) - loss(s))
    };
  }));
  const rows = scopes.map((scope, i) => {
    const values = scored.map(day => scope === "equal" ? day : [day[i]]);
    const totals = values.flat();
    const labels = totals.length, calls = totals.reduce((n, v) => n + v.calls, 0), hits = totals.reduce((n, v) => n + v.hits, 0);
    const brier = totals.reduce((n, v) => n + v.loss, 0) / (400 * labels);
    const columns = controls.map((control, j) => {
      const diffs = values.map(day => day.reduce((n, v) => n + v.gains[j], 0));
      const units = diffs.reduce((a, b) => a + b, 0);
      return { control, diffs, units, draws: new Int32Array(10000) };
    });
    return { scope, labels, calls, hits, brier, columns };
  });
  const n = matched.length, columns = rows.flatMap(r => r.columns);
  let state = 20261214;
  for (let draw = 0; draw < 10000; draw++) {
    for (let j = 0; j < n; j += 4) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      const start = Math.floor((state >>> 0) * n / (2 ** 32));
      for (let k = 0; k < 4 && j + k < n; k++) {
        const index = (start + k) % n;
        for (const col of columns) col.draws[draw] += col.diffs[index];
      }
    }
  }
  const boundIndex = Math.floor(10000 * 0.05 / columns.length);
  const results = rows.map(({ columns, ...info }) => {
    const comparisons = columns.map(({ control, units, draws }) => ({
      control, gain: units / (400 * info.labels), lower: draws.sort()[boundIndex] / (400 * info.labels)
    }));
    return { ...info, comparisons, replicate: n >= 120 && comparisons.every(c => c.gain >= .005 && c.lower > 0) };
  });
  return {
    method: SETTLEMENT_METHOD, training: false, reservedUsed: 0, votes: 0, entryClock: "reconstructed",
    dates: n, labels: 5 * n, draws: 10000, block: 4, boundIndex, results
  };
}
