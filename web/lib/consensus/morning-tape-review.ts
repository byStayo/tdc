import { createHash } from "node:crypto";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { morningWindow } from "./morning-tape.ts";
import { measureMorningBars } from "./morning-tape-bars.ts";
import { collectPriorCharts } from "./prior-hour-source.ts";
import { prepareMorningTape } from "./morning-tape-source.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { sentisenseResponse } from "./sentisense.ts";

type Options = Parameters<typeof prepareMorningTape>[1];
type Delivery = Pick<Awaited<ReturnType<typeof sentisenseResponse>>, "body" | "retrievedAt" | "sha256">;
type Pair = { short?: Delivery; long?: Delivery };
type Prior = { session: string; close: number; retrievedAt: string };

const failures = new Map([
  ["Missing or oversized intraday chart", "chart_size"],
  ["Invalid intraday bar, price basis or chronology", "bar_or_basis"],
  ["Chart contains an unexpected date", "chart_date"],
  ["Chart label and New York session disagree", "chart_label"],
  ["Empty or invalid trading interval", "empty_interval"],
  ["Missing preceding regular close", "previous_session"],
  ["Regular close disagrees with the independent delivery", "previous_close"],
  ["Incomplete premarket sample", "time_coverage"],
  ["Different chart intervals", "different_intervals"],
  ["Inconsistent quarter-hour prices", "quarter_prices"],
  ["Different quarter-hour volume", "quarter_volume"],
  ["Inconsistent premarket volume shares", "volume_share"],
]);

function bars(doc: Delivery) {
  if (!Buffer.isBuffer(doc.body) || !doc.body.byteLength || doc.body.byteLength > 225_000 ||
      createHash("sha256").update(doc.body).digest("hex") !== doc.sha256) throw Error();
  const data = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(doc.body));
  if (!Array.isArray(data) || data.some(r => !r || r.timestamp > Date.parse(doc.retrievedAt))) throw Error();
  return data;
}

// Read-only diagnosis of a failed pair. The original collector decides every
// acceptance. Nothing here can save an observation or return a price or score.
export function diagnoseMorningPair(pair: Pair, prior: Prior | undefined, cutoff: string) {
  const w = morningWindow(cutoff);
  const { short, long } = pair;
  if (!short || !long) return { reason: "check_local_receipt" };
  if (!w || cutoff >= w.opensAt || !prior || !rangeInstant(prior.retrievedAt) ||
      !rangeInstant(short.retrievedAt) || !rangeInstant(long.retrievedAt) ||
      prior.retrievedAt > short.retrievedAt || short.retrievedAt < w.earliest ||
      long.retrievedAt < short.retrievedAt || long.retrievedAt > cutoff ||
      Date.parse(long.retrievedAt) - Date.parse(short.retrievedAt) > 60_000)
    return { reason: "receipt_clock" };

  let five, fifteen;
  try { five = bars(short); fifteen = bars(long); }
  catch { return { reason: "response_integrity" }; }
  try {
    measureMorningBars(w.session, five, fifteen, prior);
    return { reason: "check_metrics_or_storage" };
  } catch (error) {
    const reason = error instanceof Error && failures.get(error.message) || "unclassified";
    if (!["time_coverage", "different_intervals", "quarter_prices", "quarter_volume", "volume_share"].includes(reason))
      return { reason };

    // Only count windows after the registered decoder validated both inputs.
    const intervals = (rows: typeof five) => new Set(rows.filter(b => b.timestamp >= w.start && b.timestamp < w.end)
      .map(b => Math.floor((b.timestamp - w.start) / 900_000)));
    const a = intervals(five), b = intervals(fifteen);
    const common = [...a].filter(i => b.has(i));
    return { reason, shortQuarters: a.size, longQuarters: b.size, commonQuarters: common.length,
      openingQuarter: common.includes(0), closingQuarter: common.includes(11),
      lastHour: common.filter(i => i >= 8).length };
  }
}

// One metered call per original request. Keep frame references in memory
// only during this invocation and never log caught provider messages.
export async function prepareReviewedMorningTape(root: string, options: Options) {
  const read = options.receive ?? sentisenseResponse;
  const frames = new Map<RangeFund, Pair>();
  const report = await prepareMorningTape(root, { ...options, receive: async (route, key) => {
    const result = await read(route, key);
    for (const fund of RANGE_FUNDS) {
      const prefix = "stocks/chart?ticker=" + fund + "&timeframe=";
      if (route !== prefix + "1D" && route !== prefix + "5D") continue;
      const pair = frames.get(fund) ?? {};
      const { body, retrievedAt, sha256 } = result;
      pair[route === prefix + "1D" ? "short" : "long"] = { body, retrievedAt, sha256 };
      frames.set(fund, pair);
    }
    return result;
  } });
  if (!frames.size && RANGE_FUNDS.every(f => report.states[f] === "prior_close")) {
    const priorCharts = await collectPriorCharts(root, options).catch(() => "review" as const);
    return { ...report, priorCharts };
  }
  const failed = RANGE_FUNDS.filter(f => report.states[f] === "source_review");
  if (!failed.length) return report;
  const cutoff = new Date().toISOString();
  const refs = await readVerifiedPrivateRegularDaily(root, cutoff).catch(() => []);
  const diagnostics = Object.fromEntries(failed.map(fund => {
    const ref = refs.find(r => r.fund === fund);
    const bar = ref?.bars.at(-1);
    const prior = bar && ref ? { session: bar.session, close: bar.close, retrievedAt: ref.retrievedAt } : undefined;
    return [fund, diagnoseMorningPair(frames.get(fund) ?? {}, prior, cutoff)];
  }));
  return { ...report, diagnostics };
}
