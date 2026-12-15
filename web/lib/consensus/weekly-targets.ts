import { exchangeSession, exchangeSessions, hasReviewedCalendarRange } from "./exchange-calendar.ts";
import { newYorkDate } from "./time.ts";
import type { Instrument, Snapshot } from "./types.ts";

export const targetGroups = ["shared", "IWM", "DIA"] as const;
export type TargetGroup = typeof targetGroups[number];
export const weeklyGroup = (fund: Instrument): TargetGroup | null =>
  fund === "SPY" || fund === "QQQ" ? "shared" : fund === "IWM" || fund === "DIA" ? fund : null;
export const weeklyNames = {
  shared: "Apple, AMD, Microsoft, NVIDIA and Qualcomm",
  IWM: "Twist Bioscience, 10x Genomics, UMB, BrightSpring and Glaukos",
  DIA: "Goldman Sachs, Caterpillar, Microsoft, UnitedHealth and Amgen",
};
export type WeeklyTargetRow = {
  group: TargetGroup;
  from: string;
  through: string;
  observedAt: string;
  higher: number;
  lower: number;
  unchanged: number;
  uncertain: number;
  copies: { edition: string; confirmedAt: string; retrievedAt: string; sha256: string }[];
};
type View = Pick<Snapshot,"cutoff"|"issuedAt"|"weeklyTargets">;
const instant = (t: string) => typeof t === "string" && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;
const move = (monday: string, offset: number) => new Date(Date.parse(monday) + offset * 86400000).toISOString().slice(0,10);

// Only completed week ends, checked against the two following opening editions.
// A holiday changes the calendar, never the choice of company or the sign.
export function weeklyTargetWindow(at: string) {
  if (!instant(at)) return null;
  const day = newYorkDate(at);
  const monday = move(day, -((new Date(day).getUTCDay() + 6) % 7));
  if (!hasReviewedCalendarRange(move(monday,-14), move(monday,4))) return null;
  const week = (offset: number) => exchangeSessions(move(monday,offset), move(monday,offset+4));
  const from = week(-14).at(-1), through = week(-7).at(-1), current = week(0);
  if (!from || !through || current.length < 3) return null;
  const expires = exchangeSession(current.at(-1)!)!.closeAt;
  if (at < exchangeSession(current[1])!.openAt || at >= expires) return null;
  return { from, through, days: current.slice(0,2), expires };
}

export function weeklyTargetScore(r: WeeklyTargetRow): -1 | 0 | 1 {
  // Even assigning every changed headcount the opposite sign must leave a lead.
  const net = r.higher - r.lower;
  return net > r.uncertain ? 1 : net < -r.uncertain ? -1 : 0;
}

const fields = (r: object, keys: string) => Object.keys(r).sort().join(",") === keys;
export function validateWeeklyTargets(s: View) {
  const rows = s.weeklyTargets;
  if (rows === undefined) return;
  const window = weeklyTargetWindow(s.cutoff);
  if (!window || !instant(s.issuedAt) || s.issuedAt < s.cutoff || s.issuedAt >= window.expires ||
      !Array.isArray(rows) || !rows.length || rows.length > 3) throw Error("Invalid weekly target window");
  let last = -1;
  const ids = new Map<number,string>();
  for (const row of rows) {
    if (!row || !fields(row,"copies,from,group,higher,lower,observedAt,through,uncertain,unchanged") ||
        targetGroups.indexOf(row.group) <= last || row.from !== window.from || row.through !== window.through ||
        !instant(row.observedAt) || newYorkDate(row.observedAt) !== window.through ||
        ![row.higher,row.lower,row.unchanged,row.uncertain].every(x => Number.isSafeInteger(x) && x >= 0) ||
        row.uncertain > 2 || row.higher + row.lower + row.unchanged + row.uncertain !== 5 ||
        !Array.isArray(row.copies) || row.copies.length !== 2)
      throw Error("Invalid weekly target aggregate");
    last = targetGroups.indexOf(row.group);
    for (const [i, c] of row.copies.entries()) {
      const session = window.days[i];
      const issued = c?.edition?.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, "T$1:$2:$3.$4Z");
      if (!c || !fields(c,"confirmedAt,edition,retrievedAt,sha256") ||
          !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(c.edition) ||
          ![issued, c.retrievedAt, c.confirmedAt].every(t => instant(t) && newYorkDate(t) === session) ||
          row.observedAt > c.retrievedAt || c.retrievedAt > issued || issued > c.confirmedAt ||
          c.confirmedAt >= exchangeSession(session)!.openAt || c.confirmedAt > s.cutoff ||
          !/^[a-f0-9]{64}$/.test(c.sha256) || /^0+$/.test(c.sha256) ||
          (i === 1 && row.copies[0].sha256 === c.sha256) || (ids.has(i) && ids.get(i) !== c.edition))
        throw Error("Invalid weekly target witnesses");
      ids.set(i,c.edition);
    }
  }
}

export function weeklyTargetCitation(row: WeeklyTargetRow) {
  return {
    id: "weekly-targets-" + row.group,
    title: "Analyst targets · two completed weeks",
    observed: row.observedAt,
    url: "https://sentisense.ai/docs/api/analyst-ratings/",
    attribution: "SentiSense analyst histories · The Daily Consensus calculation",
  };
}

export function weeklyTargetReading(s: View, fund: Instrument, at?: string) {
  const group = weeklyGroup(fund);
  if (!group || !s.weeklyTargets) return null;
  validateWeeklyTargets(s);
  const row = s.weeklyTargets.find(r => r.group === group);
  if (!row || (at && (!instant(at) || at >= weeklyTargetWindow(s.cutoff)!.expires))) return null;
  const { higher, lower, unchanged, uncertain } = row;
  const score = weeklyTargetScore(row);
  const reason = `From ${row.from} to ${row.through}, mean targets rose for ${higher} of five companies, fell for ${lower} and held steady for ${unchanged}. ` +
    (uncertain ? `Analyst counts changed for ${uncertain}. ` : "") +
    (score ? "The lead holds even if every uncertain company moved the other way. " :
      "There is no clear lead after allowing for changes in analyst counts. ") +
    `The sample covers ${weeklyNames[group]}. These are weekly comparisons. Equal counts can hide changes in who contributed.`;
  const sources = [weeklyTargetCitation(row)];
  return { rule:"weekly-target-breadth", score, kind:"observed", reason, sources } as const;
}
