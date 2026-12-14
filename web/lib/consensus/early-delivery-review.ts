import { join } from "node:path";
import { exchangeSession } from "./exchange-calendar.ts";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { decodeFiveDay, readClosingChart, replayMorningTape, type ChartDocument } from "./morning-tape-source.ts";
import { readEarlyMinuteOffsets } from "./prior-premarket-evidence.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { nextPremarketOpen } from "./tlt-premarket-signal.ts";

type Morning = Parameters<typeof replayMorningTape>[0];
type Grid = 5 | 15;
type Footprint = { offsets: number[]; step: Grid };
const minute = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const floor = (n: number, step: Grid) => n - n % step;

function checked(offsets: number[], step: 1 | Grid) {
  if (offsets.some((m, i) => !Number.isInteger(m) || m < 0 || m >= 180 || m % step || (i && offsets[i-1] >= m)))
    throw Error("Invalid early interval");
  return offsets;
}

/** Compare the locations of the intervals, not just the counts. A blank
 * minute has no observed bar in this delivery. It cannot establish that
 * no one traded. Nothing from this replay can fill a chart or a vote. */
export function compareEarlySlots(minutes: number[], charts: Footprint[]) {
  checked(minutes, 1);
  const quarters = new Set(minutes.map(m => floor(m, 15)));
  const differences = charts.map(({ offsets, step }) => {
    if (step !== 5 && step !== 15) throw Error("Unexpected chart resolution");
    const expected = new Set(minutes.map(m => floor(m, step)));
    const shown = new Set(checked(offsets, step));
    return {
      step, absent: [...expected].filter(m => !shown.has(m)).length,
      extra: [...shown].filter(m => !expected.has(m)).length
    };
  });
  return {
    activeMinutes: minutes.length, quarters: quarters.size,
    lastHour: [...quarters].filter(m => m >= 120).length,
    differences,
  };
}

function footprint(bars: { timestamp: number }[], start: number, step: Grid): Footprint {
  const offsets = bars.map(b => (b.timestamp - start) / minute).filter(m => m >= 0 && m < 180);
  return { offsets: checked(offsets, step), step };
}

async function chartAfterClose(root: string, fund: RangeFund, session: string, cutoff: string, start: number) {
  // Use the first eligible record selected by the original chart reader.
  // Never search for a later, better match.
  const chart = await readClosingChart(root, fund, cutoff);
  if (!chart) return null;
  const date = chart.retrievedAt.slice(0, 10);
  const doc = await readResearchReceipt<ChartDocument>(join(root, ".consensus/private-sentisense/intraday-review",
    fund + "-5D-" + date + ".json"));
  if (!doc || chart.session !== session || doc.sha256 !== chart.sha256 || doc.retrievedAt !== chart.retrievedAt)
    throw Error("Changed closing chart");
  return footprint(decodeFiveDay(doc, fund, chart.retrievedAt, cutoff), start, 15);
}

const diff = (list: ReturnType<typeof compareEarlySlots>["differences"]) =>
  list.some(x => x.absent || x.extra) ? "different" as const : "matched" as const;

type Check = "waiting" | "matched" | "different" | "review";
type Delivery = {
  fund: RangeFund; capture: Check; later: Check;
  coverage?: ReturnType<typeof compareEarlySlots>;
};
export type EarlyDeliveryReview = {
  session: string; cutoff: string; rows: Delivery[]; verified: number; laterOnly: number; review: number;
};

export async function reviewEarlyDelivery(root: string, asOf: string): Promise<EarlyDeliveryReview> {
  if (!rangeInstant(asOf)) throw Error("Invalid delivery review time");
  const session = priorRegularDay(asOf);
  // Replay sealed records inside their own validity windows, even when
  // the owner inspects the board after the next bell. Never extend expiry.
  const bell = Date.parse(exchangeSession(session)!.openAt);
  const start = bell - 330 * minute;
  const morning = iso(bell - 1);
  const cutoff = iso(Math.min(Date.parse(asOf), Date.parse(nextPremarketOpen(session)) - 1));
  let references: ReturnType<typeof readVerifiedPrivateRegularDaily> | undefined;
  async function compare(fund: RangeFund): Promise<Delivery> {
    let minutes;
    try {
      minutes = await readEarlyMinuteOffsets(root, fund, session, cutoff);
    } catch { return { fund, capture: "review", later: "review" }; }
    if (!minutes) return { fund, capture: "waiting", later: "waiting" };
    const charts: Footprint[] = [];
    let capture: Check = "waiting", later: Check = "waiting";
    try {
      const record = await readResearchReceipt<Morning>(join(root, ".consensus/private-sentisense/morning-tape-v1",
        session + "-" + fund + ".json"));
      if (record) {
        references ??= readVerifiedPrivateRegularDaily(root, morning);
        replayMorningTape(record, fund, await references, morning);
        const bars = (doc: ChartDocument) => JSON.parse(Buffer.from(doc.base64, "base64").toString("utf8"));
        charts.push(footprint(bars(record.packet.five), start, 5), footprint(bars(record.packet.fifteen), start, 15));
        capture = diff(compareEarlySlots(minutes, charts).differences);
      }
    } catch { capture = "review"; }
    try {
      const chart = await chartAfterClose(root, fund, session, cutoff, start);
      if (chart) {
        later = diff(compareEarlySlots(minutes, [chart]).differences);
        charts.push(chart);
      }
    } catch { later = "review"; }
    return { fund, capture, later, coverage: compareEarlySlots(minutes, charts) };
  }
  const rows = await Promise.all(RANGE_FUNDS.map(compare));
  const issue = (r: Delivery) => [r.capture, r.later].some(s => s === "different" || s === "review");
  return {
    session, cutoff, rows,
    verified: rows.filter(r => r.capture === "matched" && !issue(r)).length,
    laterOnly: rows.filter(r => r.capture === "waiting" && r.later === "matched").length,
    review: rows.filter(issue).length,
  };
}
