import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { exchangeSession } from "./exchange-calendar.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { nextPremarketOpen, TLT_PREMARKET_ID } from "./tlt-premarket-signal.ts";
import { newYorkDate } from "./time.ts";
import { readSessionDirections } from "./regular-direction-collection.ts";
import { loadPriorPremarketEvidence } from "./prior-premarket-evidence.ts";
import type { Signal } from "./types.ts";

const prefix = "mh-session-";
const kinds = ["regular", "premarket"] as const;
type Kind = typeof kinds[number];
const stocks = RANGE_FUNDS.filter(f => f !== "TLT");
const day = 86_400_000;
const id = (kind: Kind, fund: RangeFund | "MARKET") => prefix + kind + "-" + fund;
const preMinutes = ["First recorded minute", "Last recorded minute", "Recorded minutes"];
const hash = (s: unknown) => createHash("sha256").update(JSON.stringify(s)).digest("hex");

function base(kind: Kind, fund: RangeFund | "MARKET", session: string, retrievedAt: string,
  sha256: string, cutoff: string, title: string, metrics: Signal["metrics"]): Signal {
  const clock = exchangeSession(session);
  if (!clock || !rangeInstant(cutoff) || !rangeInstant(retrievedAt) || !/^[a-f0-9]{64}$/.test(sha256) ||
      retrievedAt < clock.closeAt || retrievedAt > cutoff || session >= newYorkDate(retrievedAt))
    throw Error("Invalid prior session source or clock");
  const early = kind === "premarket";
  const observedAt = early ? new Date(Date.parse(clock.openAt) - 1).toISOString() : clock.closeAt;
  const next = nextPremarketOpen(session);
  const expires = early ? next : exchangeSession(next.slice(0, 10))!.closeAt;
  if (cutoff >= expires) throw Error("Expired prior session");
  return {
    id: id(kind, fund), family: early ? "premarket" : "technicals", title, shortLabel: title,
    instruments: [fund], directionalInstruments: [], status: "available",
    scores: { daily: null, weekly: null, monthly: null }, unit: metrics[0].unit, metrics,
    series: [{ date: session, value: metrics[0].value }],
    staleAfterDays: (Date.parse(expires) - Date.parse(observedAt) - 1) / day,
    source: { name: "Market History", url: "https://getmarkethistory.com/docs/bars/", observedAt,
      releasedAt: null, retrievedAt, sha256, frequency: "completed exchange sessions",
      attribution: "Market History consolidated US equities. Calculations by The Daily Consensus.",
      usage: "Derived indicators only. Raw prices remain private." },
    summary: "", methodology: "", limitation: "",
  };
}

export function sessionSignal(kind: Kind, fund: RangeFund, session: string, retrievedAt: string,
  sha256: string, cutoff: string, values: number[]) {
  const [value, first, last, count] = values;
  const early = kind === "premarket";
  if (!RANGE_FUNDS.includes(fund) || !kinds.includes(kind) || !values.every(Number.isFinite) ||
      (early ? values.length !== 4 || value <= -100 || value !== Number(value.toFixed(1)) ||
        ![first,last,count].every(Number.isInteger) || first < 240 || last > 569 || count < 2 || count > last - first + 1
        : values.length !== 1 || ![-1, 0, 1].includes(value))) throw Error("Invalid session indicator");
  const metrics = [{ date: session, value, label: early ? "Premarket change" : "Regular-session direction",
    unit: early ? "%" : "direction" }];
  if (early) for (const [i, label] of preMinutes.entries())
    metrics.push({ label, date: session, value: values[i + 1], unit: i === 2 ? "minutes" : "minutes after midnight ET" });
  const time = (n: number) => Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
  const move = value > 0 ? "higher than" : value < 0 ? "lower than" : "level with";
  const title = fund + (early ? " · Prior premarket change" : " · Regular-session direction");
  return { ...base(kind, fund, session, retrievedAt, sha256, cutoff, title, metrics),
    summary: early ? `On ${session}, ${fund} moved ${value.toFixed(1)}% from ${time(first)} to ${time(last)} a.m. Eastern. The feed recorded trades in ${count} of 330 minutes.`
      : `On ${session}, ${fund} closed ${move} its regular-session open.`,
    methodology: early ? "Use the first and last recorded trades in the previous 4–9:29 a.m. Eastern window. Confirm active minutes against the consolidated coverage report and round to one decimal place."
      : "Compare the previous regular session’s as-traded opening and closing prices. Report +1 for up, −1 for down or 0 for flat.",
    limitation: early ? "Inactive minutes are skipped. This describes a prior morning and expires at the next opening bell."
      : "This records a completed move. It cannot supply an adjusted return, a verified technical setup or a forecast." };
}

function breadth(kind: Kind, rows: Signal[], cutoff: string): Signal | undefined {
  const group = stocks.map(fund => rows.find(s => s.id === id(kind, fund))).filter((s): s is Signal => !!s);
  if (group.length !== stocks.length || !group.every(s => s.source.observedAt === group[0].source.observedAt)) return;
  const session = group[0].metrics[0].date;
  const votes = group.map(s => Math.sign(s.metrics[0].value));
  const metrics = [1,-1,0].map((v,i) => ({label: ["Advancing", "Declining", "Flat"][i],
    value: votes.filter(x => x === v).length, date: session, unit: "ETFs"}));
  const period = kind === "premarket" ? "premarket" : "regular session";
  const sha256 = hash(group.map(s => [s.id, s.source.sha256, s.metrics]));
  return { ...base(kind, "MARKET", session, group.map(s => s.source.retrievedAt).sort().at(-1)!, sha256, cutoff,
      "Equity ETF breadth · " + period, metrics),
    summary: `During the ${period} on ${session}, ${metrics[0].value} equity ETFs rose, ${metrics[1].value} fell and ${metrics[2].value} were flat.`,
    methodology: "Count SPY, QQQ, IWM and DIA once each using the sign of each reported move. TLT is tracked separately.",
    limitation: "The four funds overlap. Flat includes moves rounded to zero in the premarket. This carries no forecast vote." };
}

export function validateSessionSignals(signals: Signal[], cutoff: string) {
  const rows = signals.filter(s => s.id.startsWith(prefix));
  if (!rows.length) return;
  const canonical: Signal[] = [];
  for (const kind of kinds) {
    for (const fund of RANGE_FUNDS) {
      const row = rows.find(s => s.id === id(kind, fund));
      if (row) canonical.push(sessionSignal(kind, fund, row.metrics[0].date, row.source.retrievedAt,
        row.source.sha256!, cutoff, row.metrics.map(m => m.value)));
    }
    const market = breadth(kind, canonical, cutoff);
    if (market) canonical.push(market);
  }
  if (rows.length !== canonical.length || canonical.some(row => !isDeepStrictEqual(row, rows.find(s => s.id === row.id))))
    throw Error("Session indicators differ from reported evidence");
}

/** Offline only. Never substitute a prior observation for the pending current
 * tape, the multi-day technical setup or a registered study's native receipt. */
export async function sessionSignals(root: string, cutoff: string) {
  const [daily, early] = await Promise.all([
    readSessionDirections(root, cutoff).catch(() => null),
    loadPriorPremarketEvidence(root, cutoff).catch(() => []),
  ]);
  const rows: Signal[] = [];
  for (const r of daily?.rows ?? []) {
    const next = nextPremarketOpen(r.session);
    if (cutoff < exchangeSession(next.slice(0,10))!.closeAt)
      rows.push(sessionSignal("regular", r.fund, r.session, r.retrievedAt, r.receiptSha256, cutoff, [r.direction]));
  }
  for (const p of early) if (p.status === "observed") {
    const bell = Date.parse(exchangeSession(p.session)!.openAt);
    const minutes = (at: string) => 570 + (Date.parse(at) - bell) / 60000;
    rows.push(sessionSignal("premarket", p.fund, p.session, p.retrievedAt, p.sha256, cutoff,
      [p.changePct, minutes(p.firstMinute), minutes(p.lastMinute), p.activeMinutes]));
  }
  for (const kind of kinds) {
    const market = breadth(kind, rows, cutoff);
    if (market) rows.push(market);
  }
  return rows;
}

export function replaceSessionSignals(signals: Signal[], fresh: Signal[] | undefined, cutoff: string) {
  const rows = fresh ?? signals.filter(s => s.id.startsWith(prefix) && s.source.observedAt &&
    Date.parse(cutoff) - Date.parse(s.source.observedAt) <= s.staleAfterDays * day);
  validateSessionSignals(rows, cutoff);
  const next = signals.filter(s => !s.id.startsWith(prefix));
  const covered = rows.filter(s => s.family === "premarket" && s.metrics[1]?.value === 240 &&
    s.metrics[2]?.value === 569).map(s => s.instruments[0]);
  return [...next.flatMap(s => {
    if (s.id !== "previous-premarket-bars") return [s];
    const instruments = s.instruments.filter(f => !covered.includes(f));
    return instruments.length ? [{...s, instruments}] : [];
  }), ...rows];
}

// Reopen immutable native receipts under the publication lock. Public archive
// verification can reproduce the indicators without access to those files.
export async function verifySessionOriginals(root: string, signals: Signal[], cutoff: string) {
  // The archived market breadth is separately reconstructed from members.
  // Compare each current technical and each individual premarket reading
  // with the same issuer, auction and session receipts used for collection.
  const first=signals.filter(s=>s.status==="available" && (s.id.startsWith("firstrate-technical-") ||
    (s.id.startsWith("firstrate-premarket-") && s.id!=="firstrate-premarket-equity-breadth")));
  if(first.length){
    const {loadFirstRateTechnicals,loadFirstRatePremarket}=await import("./firstrate.ts");
    const checked=[
      ...first.some(s=>s.family==="technicals") ? await loadFirstRateTechnicals(root,cutoff,()=>{}) : [],
      ...first.some(s=>s.family==="premarket") ? await loadFirstRatePremarket(root,cutoff) : [],
    ];
    if(first.some(s=>!isDeepStrictEqual(s,checked.find(row=>row.id===s.id))))
      throw Error("FirstRate technical or premarket reading differs from its verified original");
  }
  const tlt = signals.find(s => s.id === TLT_PREMARKET_ID && s.status === "available");
  if (tlt) {
    const { loadTltPremarket } = await import("./market-history-premarket.ts");
    if (!isDeepStrictEqual(tlt, await loadTltPremarket(root,cutoff)))
      throw Error("TLT premarket differs from its four private originals");
  }
  const declared = signals.filter(s => s.id.startsWith(prefix));
  if (!declared.length) return;
  const rows = await sessionSignals(root, cutoff);
  if (declared.some(s => !isDeepStrictEqual(s, rows.find(row => row.id === s.id))))
    throw Error("Session observations differ from their private originals");
}
