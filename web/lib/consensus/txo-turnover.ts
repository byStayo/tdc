/** Taiwan Futures Exchange. Only OGDL 1.0 datasets 11322 and 11320.
 * All contract counts stay in private research. */
export type Turnover = {
  date: string;
  putVolume: number;
  callVolume: number;
  putOpen: number;
  callOpen: number;
};

export function requireTxo(value: unknown, reason: string): asserts value {
  if (!value) throw Error("TAIEX options: " + reason);
}

const header = "日期,賣權成交量,買權成交量,買賣權成交量比率%,賣權未平倉量,買權未平倉量,買賣權未平倉量比率%";

export function txoDate(s: string) {
  requireTxo(/^20\d{6}$/.test(s), "invalid date");
  const date = s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6);
  const t = new Date(date);
  requireTxo(Number.isFinite(+t) && t.toISOString().slice(0, 10) === date && t.getUTCDay() % 6, "invalid trading day");
  return date;
}

function count(s: string) {
  requireTxo(/^[1-9]\d{0,8}$/.test(s), "invalid count");
  return Number(s);
}

function ratio(put: number, call: number, value: string) {
  // The exchange reports hundredths of a percent. No binary float tie-breaking.
  const rounded = (BigInt(put) * 20000n + BigInt(call)) / (BigInt(call) * 2n);
  requireTxo(/^(?:0|[1-9]\d*)\.\d\d$/.test(value) && BigInt(value.replace(".", "")) === rounded, "published ratio differs");
}

export function parseTxo(raw: string) {
  requireTxo(raw.length < 5000 && !raw.includes("\0"), "unexpected response");
  const [columns, ...lines] = raw.replace(/^\uFEFF/, "").replace(/\r?\n$/, "").split(/\r?\n/);
  requireTxo(columns === header && lines.length >= 6 && lines.length <= 24, "report shape");
  let previous = "";
  return lines.map(line => {
    const row = line.split(",");
    requireTxo(row.length === 7, "column count");
    const date = txoDate(row[0]);
    requireTxo(!previous || date < previous, "dates must descend");
    previous = date;
    const putVolume = count(row[1]), callVolume = count(row[2]), putOpen = count(row[4]), callOpen = count(row[5]);
    ratio(putVolume, callVolume, row[3]);
    ratio(putOpen, callOpen, row[6]);
    return { date, putVolume, callVolume, putOpen, callOpen };
  });
}

// Positive when put share of trading, compared with put share of outstanding
// contracts, is lower than its prior five local trading day average.
export function txoSign(report: readonly Turnover[]): -1 | 0 | 1 {
  requireTxo(report.length >= 6, "short lookback");
  let n = 0n, d = 1n;
  for (const [i, r] of report.slice(0, 6).entries()) {
    requireTxo((!i || report[i - 1].date > r.date) &&
      [r.putVolume, r.callVolume, r.putOpen, r.callOpen].every(x => Number.isSafeInteger(x) && x > 0), "invalid window");
    const [pv, cv, po, co] = [r.putVolume, r.callVolume, r.putOpen, r.callOpen].map(BigInt);
    const denominator = (pv + cv) * (po + co);
    n = n * denominator + d * (pv * co - po * cv) * (i === 0 ? -5n : 1n);
    d *= denominator;
  }
  return n > 0n ? 1 : n < 0n ? -1 : 0;
}
