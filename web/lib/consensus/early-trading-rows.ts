import type { Instrument, Signal } from "./types.ts";

const funds = ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const;

// Include only an individually verified row for this issue's New York date.
// TLT can be displayed, but can never replace a missing equity fund.
export function earlyTradingRows(signals: Signal[], date: string) {
  const rows = funds.flatMap(fund => {
    const matches = signals.filter(row => row.id === "morning-tape-" + fund);
    if (matches.length !== 1) return [];
    const row = matches[0];
    if (row.family !== "premarket" || row.status !== "available" ||
        row.instruments.length !== 1 || row.instruments[0] !== fund || row.metrics.length !== 7 ||
        !row.metrics.every(m => m.date === date && Number.isFinite(m.value))) return [];
    const [gap, move, width, share] = row.metrics.map(m => m.value);
    return [{ fund, gap, move, width, share, row }];
  });
  const missing = funds.filter(f => f !== "TLT" && !rows.some(r => r.fund === f));
  return { rows, missing };
}

export function partialEarlyTrading(signals: Signal[], date: string, instrument: Instrument) {
  if (instrument !== "MARKET" || signals.some(s => s.id === "morning-tape-MARKET") ||
      !signals.some(s => s.id === "premarket-bars" && s.family === "premarket" &&
        s.status === "unavailable" && s.instruments.includes("MARKET"))) return null;
  const panel = earlyTradingRows(signals, date);
  return panel.rows.length && panel.missing.length ? panel : null;
}
