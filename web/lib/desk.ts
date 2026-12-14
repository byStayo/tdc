import { instrumentReport } from "./instrument-reports.ts";
import { isPublicSymbol } from "./public-normalization.ts";
import type { Signal } from "./consensus/types.ts";

export const sections = ["brief", "reports", "market", "positioning", "news", "archive", "watchlist", "sources"] as const;
export type DeskView = typeof sections[number];

export function deskUrl(view: DeskView, symbol = "SPY") {
  if (view === "reports") return "/research-desk?report=" + encodeURIComponent(symbol);
  const params = new URLSearchParams();
  if (view !== "brief") params.set("section", view);
  if (symbol !== "SPY") params.set("symbol", symbol);
  return "/research-desk" + (params.size ? "?" + params : "");
}

type Query = Record<string, string | string[] | undefined>;

export function deskSelection(params: Query) {
  const report = params.report !== undefined;
  const raw = report ? params.report : params.symbol ?? "SPY";
  if (typeof raw !== "string" || !isPublicSymbol(raw.toUpperCase())) return null;
  const symbol = raw.toUpperCase();
  const view = report ? "reports" : sections.find(id => id === (params.section ?? "brief"));
  if (!view) return null;
  const fund = view === "reports" ? instrumentReport(symbol) : undefined;
  return { view, symbol, fund };
}

// Limit this separate context panel to dated, published Treasury observations.
// Never remove a gap in a broken series and join the surrounding points.
export function treasuryContext(signals: Signal[]) {
  return [2, 10, 30].flatMap(years => {
    const s = signals.find(signal => signal.id === "fred-DGS" + years);
    if (!s || s.status !== "available" || s.unit !== "%" ||
        !s.source.url.startsWith("https://home.treasury.gov/")) return [];
    const points = s.series.slice(-60);
    if (points.length < 2 || points.at(-1)?.date !== s.source.observedAt ||
        points.some(({date, value}, i) => !Number.isFinite(value) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0, 10) !== date ||
          (i > 0 && points[i-1].date >= date))) return [];
    return [{ years, source: s.source.url, points: points.map(({ date, value }) => ({ date, value })) }];
  });
}
export type YieldSeries = ReturnType<typeof treasuryContext>[number];
