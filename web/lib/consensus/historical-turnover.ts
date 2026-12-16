import type { SessionPrice } from "./evaluation.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { digest } from "./history.ts";
import { isFullKibotSession } from "./kibot.ts";
import { chronologicalSplit, predict, trainCandidate, type TrainingRow } from "./learning.ts";
import { profileBands, type OptionEvidence } from "./option-profile-source.ts";
import { boundary } from "./prelaunch-domestic-prices.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { newYorkTimestamp } from "./time.ts";

export const historicalTurnover = "prior-session-put-turnover-2026-v1";
export const lastHistoricalDate = "2026-11-02";
export const turnoverCalendar = "c647bafed0ca3d5de07c0568c5f6da0ecf532152284533c775708ff5f5e253a7";
type Row = OptionEvidence["rows"][number];
type Table = Map<string, Row>;
const fields = ["putOi", "callOi", "putVol", "callVol", "atmIv", "atmIv60", "atmIv90", "iv25p", "iv25c", "skew25d"] as const;
const sides = ["putOi", "callOi", "putVol", "callVol"] as const;
const sign = (n: number) => n > 0 ? 1 : n < 0 ? -1 : 0;

// A second vintage can confirm each observation but cannot repair gaps in
// the December calendar. No outcomes are used to decide which dates to keep.
export function compareTurnoverInputs(earlier: Row[], later: Row[]): Table {
  function dated(rows: Row[]) {
    const table: Table = new Map();
    let last = "";
    for (const r of rows) {
      if (!r || typeof r.date !== "string" || r.date <= last || !/^\d{4}-\d\d-\d\d$/.test(r.date) ||
        !Number.isFinite(Date.parse(r.date)) || new Date(r.date).toISOString().slice(0, 10) !== r.date) throw Error("Bad option dates");
      last = r.date;
      if (r.date <= lastHistoricalDate) table.set(r.date, r);
    }
    return table;
  }
  const prior = dated(earlier), recent = dated(later);
  for (const [date, r] of recent) {
    const first = prior.get(date);
    if (!first || fields.some(k => !Number.isFinite(r[k]) || first[k] !== r[k]) ||
      sides.some(k => !Number.isSafeInteger(r[k]) || r[k] <= 0))
      throw Error("Turnover inputs missing or revised between option files");
  }
  return recent;
}

export function turnoverSigns(quintiles: readonly number[]) {
  if (quintiles.length !== 5 || quintiles.some(x => !Number.isInteger(x) || x < 1 || x > 5))
    throw Error("Five ordered option quintiles required");
  const funds = quintiles.map(q => sign(3 - q));
  return { funds, market: sign(funds.slice(0, 4).reduce<number>((sum, value) => sum + value, 0)) };
}

export function turnoverRoster(tables: Table[]) {
  if (tables.length !== 5 || tables.some(t => t.size !== 224)) throw Error("Require two complete options deliveries on all five ETFs");
  const days = exchangeSessions("2026-01-01", lastHistoricalDate);
  const absent = days.filter(d => tables.some(t => !t.has(d)));
  if (days.length !== 210 || absent.length !== 1 || absent[0] !== "2026-01-30" ||
    tables[0].has(absent[0]) || tables.slice(1).some(t => !t.has(absent[0])))
    throw Error("The original options calendar changed");
  const rows = [];
  for (let i = 65; i < days.length; i++) {
    const dates = days.slice(i - 65, i), prior = exchangeSession(days[i - 1])!, target = exchangeSession(days[i])!;
    if (![prior, target].every(c => isFullKibotSession(c.openAt, c.closeAt)) || dates.includes(absent[0])) continue;
    const issuedAt = newYorkTimestamp(target.session.replaceAll("-", "") + "T080000")!;
    if (!issuedAt || !(prior.closeAt < issuedAt && issuedAt < target.openAt && target.closeAt < boundary))
      throw Error("Turnover inputs must precede the full historical target");
    const bands = tables.map(table => profileBands(dates.map(d => table.get(d)!), prior.session).turnover);
    rows.push({ day: target.session, source: prior.session, issuedAt, closeAt: target.closeAt, bands, ...turnoverSigns(bands) });
  }
  if (rows.length !== 125 || digest(rows.map(r => r.day)) !== turnoverCalendar)
    throw Error("Different historical turnover dates");
  return rows;
}

type Point = ReturnType<typeof turnoverRoster>[number];
export type Comparison = "fund" | "market";
export function turnoverRows(fund: RangeFund, scope: Comparison, points: Point[], prices: SessionPrice[]): TrainingRow[] {
  const byDay = new Map(prices.map(p => [p.session, p]));
  const index = RANGE_FUNDS.indexOf(fund);
  if (index < 0 || !["fund", "market"].includes(scope) || scope === "market" && fund === "TLT" ||
    byDay.size !== prices.length || prices.some(p => p.closeAt >= boundary || p.session > lastHistoricalDate))
    throw Error("Turnover comparison has an invalid fund or price calendar");
  function price(day: string) {
    const p = byDay.get(day), c = exchangeSession(day);
    if (!p || !c || p.openAt !== c.openAt || p.closeAt !== c.closeAt || !isFullKibotSession(c.openAt, c.closeAt) ||
      ![p.open, p.close].every(n => Number.isFinite(n) && n > 0)) throw Error("Invalid historical turnover session");
    return p;
  }
  return points.map(row => {
    const previous = price(row.source), target = price(row.day);
    const signs = turnoverSigns(row.bands);
    if (row.closeAt !== target.closeAt || !row.issuedAt || row.issuedAt !== newYorkTimestamp(row.day.replaceAll("-", "") + "T080000") ||
      previous.closeAt >= row.issuedAt || row.issuedAt >= target.openAt ||
      exchangeSessions(row.source, row.day).length !== 2 || signs.market !== row.market || signs.funds.join() !== row.funds.join())
      throw Error("Historical turnover time or direction changed");
    const candidate = scope === "market" ? row.market : row.funds[index];
    return {
      id: scope + "-" + fund + "-" + row.day, engineVersion: historicalTurnover, issuedAt: row.issuedAt,
      labelKnownAt: target.closeAt, features: [sign(previous.close - previous.open), candidate], up: target.close > target.open ? 1 : 0
    };
  });
}

export function turnoverFits(rows: TrainingRow[]) {
  if (rows.length !== 125 || digest(rows.map(r => r.issuedAt.slice(0, 10))) !== turnoverCalendar ||
    rows.some(r => r.engineVersion !== historicalTurnover || r.labelKnownAt >= boundary || r.features.length !== 2 ||
      r.features.some(v => ![-1, 0, 1].includes(v)))) throw Error("Turnover requires the complete signed panel");
  const combined = trainCandidate(rows, boundary);
  const control = trainCandidate(rows.map(r => ({ ...r, features: r.features.slice(0, 1) })), boundary);
  const { train, validation, test } = chronologicalSplit(rows);
  if (combined.status !== "evaluated" || control.status !== "evaluated" || train.length !== 75 || validation.length !== 25 || test.length !== 25 ||
    digest(combined.split) !== digest(control.split) || combined.baseRateBrier !== control.baseRateBrier)
    throw Error("Historical turnover split changed");
  const prevalence = train.reduce<number>((s, r) => s + r.up, 0) / train.length;
  const losses = test.map((r): [number, number, number] => {
    const loss = (p: number) => (r.up - p) ** 2;
    const full = loss(predict(combined.model, r.features));
    return [loss(predict(control.model, r.features.slice(0, 1))) - full, loss(prevalence) - full, loss(.5) - full];
  });
  const active = test.filter(r => r.features[1] !== 0);
  const correct = active.filter(r => (r.features[1] > 0) === !!r.up);
  return {
    losses, metrics: {
      ...combined.split, samples: rows.length, active: active.length, correct: correct.length,
      combined: combined.candidateBrier, control: control.candidateBrier, trainingBase: combined.baseRateBrier, coin: combined.coinBrier,
      coefficient: combined.model.weights[1], combinedHash: combined.datasetHash, controlHash: control.datasetHash,
    }
  };
}
