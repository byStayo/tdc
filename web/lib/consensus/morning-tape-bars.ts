import { exchangeSession } from "./exchange-calendar.ts";
import { newYorkDate } from "./time.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";

type Bar = {
  timestamp: number; open: number; high: number; low: number; close: number; volume: number;
  session: "pre" | "regular" | "post"; date: string; adjusted: true
};
type Ohlcv = Pick<Bar, "open" | "high" | "low" | "close" | "volume">;
const minute = 60_000;
const positive = (n: number) => Number.isFinite(n) && n > 0;
const dex = (n: number) => Number((100 * n).toFixed(1)) || 0;
const fields = ["adjusted", "close", "date", "high", "low", "open", "session", "timestamp", "volume"];
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const time = (n: number) => String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
function decode(chart: unknown, step: 5 | 15, session: string) {
  if (!Array.isArray(chart) || !chart.length || chart.length > 384)
    throw Error("Missing or oversized intraday chart");
  const rows: Bar[] = chart;
  let prior = 0;
  for (const row of rows) {
    if (!row || !Number.isSafeInteger(row.timestamp) || row.timestamp <= prior || row.timestamp % (step * minute) ||
      row.adjusted !== true || !Number.isSafeInteger(row.volume) || row.volume <= 0 ||
      ![row.open, row.high, row.low, row.close].every(positive) || row.low > Math.min(row.open, row.close) ||
      row.high < Math.max(row.open, row.close) || Object.keys(row).sort().join() !== fields.join())
      throw Error("Invalid intraday bar, price basis or chronology");
    prior = row.timestamp;
    const day = newYorkDate(new Date(row.timestamp).toISOString());
    const clock = exchangeSession(day);
    if (!clock || day > session || Date.parse(session) - Date.parse(day) > 14 * 86400000)
      throw Error("Chart contains an unexpected date");
    const et = (row.timestamp - Date.parse(clock.openAt)) / minute + 570;
    const close = (Date.parse(clock.closeAt) - Date.parse(clock.openAt)) / minute + 570;
    const label = (step === 15 ? weekdays[new Date(day).getUTCDay()] + " " : "") + time(et);
    if (et < 240 || et >= close + 240 || row.date !== label ||
      row.session !== (et < 570 ? "pre" : et < close ? "regular" : "post"))
      throw Error("Chart label and New York session disagree");
  }
  return rows;
}
function combine(bars: Ohlcv[]): Ohlcv {
  const volume = bars.reduce((sum, b) => sum + b.volume, 0);
  if (!bars.length || !Number.isSafeInteger(volume) || volume < 1) throw Error("Empty or invalid trading interval");
  return {
    open: bars[0].open, high: Math.max(...bars.map(r => r.high)), low: Math.min(...bars.map(r => r.low)),
    close: bars.at(-1)!.close, volume
  };
}
function share(bars: Bar[], start: number) {
  const final = combine(bars.filter(row => row.timestamp >= start + 120 * minute)).volume;
  const total = BigInt(combine(bars).volume);
  return Number((BigInt(final) * 200n + total) / (2n * total));
}

/** Price arithmetic only. The separate receipt reader binds ticker and publication clocks.
 * This can also be run on historical deliveries for a private source check. */
export function measureMorningBars(session: string, five: unknown, fifteen: unknown,
  reference: { session: string; close: number }) {
  const clock = exchangeSession(session);
  if (!clock || !positive(reference.close) || priorRegularDay(clock.openAt) !== reference.session)
    throw Error("Missing preceding regular close");
  const previous = exchangeSession(reference.session)!;
  const start = Date.parse(clock.openAt) - 330 * minute, end = start + 180 * minute;
  const during = (b: Bar) => b.timestamp >= start && b.timestamp < end;
  const short = decode(five, 5, session).filter(during);
  const wide = decode(fifteen, 15, session);
  const long = wide.filter(during);
  const opening = Date.parse(previous.openAt), closing = Date.parse(previous.closeAt);
  const regular = wide.filter(b => b.timestamp >= opening && b.timestamp < closing);
  // No comparison across conflicting share bases. A prior close from
  // another day, a postmarket print or a partial close cannot fill this slot.
  if (!regular.length || regular.length * 15 * minute !== closing - opening ||
    regular.some((b, i) => b.timestamp !== opening + i * 15 * minute) ||
    regular.at(-1)!.close !== reference.close)
    throw Error("Regular close disagrees with the independent delivery");

  // Compare the two resolutions, including identical gaps. These are
  // delivery checks within one service, not two independent trading feeds.
  const group = new Map<number, Bar[]>();
  for (const b of short) {
    const stamp = b.timestamp - b.timestamp % (15 * minute);
    if (!group.has(stamp)) group.set(stamp, []);
    group.get(stamp)!.push(b);
  }
  if (long.length !== group.size || long.length < 8 || long[0].timestamp !== start ||
    long.at(-1)!.timestamp !== end - 15 * minute ||
    ![0, 1, 2].every(hour => long.some(b => Math.floor((b.timestamp - start) / (60 * minute)) === hour)))
    throw Error("Incomplete premarket sample");
  for (const b of long) {
    const part = group.get(b.timestamp);
    if (!part) throw Error("Different chart intervals");
    const row = combine(part);
    if (row.open !== b.open || row.close !== b.close || row.high !== b.high || row.low !== b.low)
      throw Error("Inconsistent quarter-hour prices");
    // For n shorter bars allow an integer residual of 0..n-1 shares
    // when combining their reported whole-share totals. The displayed
    // activity share must independently round to the same whole percent.
    if (b.volume < row.volume || b.volume - row.volume >= part.length) throw Error("Different quarter-hour volume");
  }
  const prices = combine(short), wider = combine(long);
  const volumeShare = share(short, start);
  if (share(long, start) !== volumeShare || BigInt(wider.volume - prices.volume) * 10_000n > BigInt(wider.volume))
    throw Error("Inconsistent premarket volume shares");
  const minutes = (b: Bar) => 240 + (b.timestamp - start) / minute;
  return [dex(prices.open / reference.close - 1), dex(prices.close / prices.open - 1),
  dex((prices.high - prices.low) / prices.open), volumeShare, minutes(short[0]), minutes(short.at(-1)!), short.length];
}

/** Compare only completed, contiguous full sessions. A current premarket
 * sample can be missing even when the preceding regular day is intact. */
export function regularSessionFromChart(chart: unknown, through: string, session: string) {
  const clock = exchangeSession(session);
  if (!clock || through < session || Date.parse(clock.closeAt) - Date.parse(clock.openAt) !== 390 * minute)
    throw Error("A full regular session is required for comparison");
  const start = Date.parse(clock.openAt);
  const regular = decode(chart, 15, through)
    .filter(b => b.timestamp >= start && b.timestamp < Date.parse(clock.closeAt));
  if (regular.length !== 26 || regular.some((b,i) => b.session !== "regular" || b.timestamp !== start + i * 15 * minute))
    throw Error("The regular day requires all 26 fifteen-minute bars");
  return { firstHour: combine(regular.slice(0, 4)), full: combine(regular) };
}
