import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hoursFromChart, readPriorHours, verifyPriorHours } from "../lib/consensus/prior-hour-source.ts";
import { HOUR_PREFIX, HOUR_SOURCE, priorHourSignals, priorHourWindow, replacePriorHours, validatePriorHours } from "../lib/consensus/prior-hours.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { prepareReviewedMorningTape } from "../lib/consensus/morning-tape-review.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { validateMorningTape } from "../lib/consensus/morning-tape.ts";
import { readMorningTape } from "../lib/consensus/morning-tape-source.ts";
import { effectiveStatus } from "../lib/consensus/engines/v2.ts";

const cutoff = "2026-12-14T12:40:00.000Z", bell = "2026-12-14T14:30:00.000Z";
const session = "2026-12-11", stamp = Date.parse(session + "T14:30:00Z");
const bars = Array.from({ length: 30 }, (_, i) => {
  const start = stamp + (i - 4) * 900_000;
  return {
    timestamp: start, date: "Fri " + new Date(start - 18_000_000).toISOString().slice(11, 16),
    session: i < 4 ? "pre" : "regular", open: 6, low: 3, high: 9, close: i < 4 ? 6 : i > 25 ? 5 : 7,
    volume: 20, adjusted: true,
  };
});
function delivery(data = bars) {
  const body = Buffer.from(JSON.stringify(data));
  return { body, retrievedAt: cutoff, sha256: createHash("sha256").update(body).digest("hex"), temporary: false };
}
function chart(data = bars, fund = "IWM") {
  const { body, sha256, retrievedAt } = delivery(data);
  return { path: "stocks/chart?ticker=" + fund + "&timeframe=5D", sha256, retrievedAt, base64: body.toString("base64") };
}

test("four real intervals are needed per hour, flat is not up, missing never becomes flat", () => {
  const doc = chart();
  assert.deepEqual(hoursFromChart(doc, "IWM", cutoff),
    { fund: "IWM", session, retrievedAt: cutoff, sha256: doc.sha256, before: 0, first: 4, last: 0 });
  assert.equal(hoursFromChart(chart(bars.slice(1)), "IWM", cutoff).before, null);
  assert.equal(hoursFromChart(chart(bars.filter((_, i) => i !== 1)), "IWM", cutoff).first, 4);
  for (const data of [bars.slice(0, -1), bars.filter((_, i) => i !== 16), [...bars, bars[29]], [...bars].reverse(),
      [{ ...bars[0], adjusted: false }, ...bars.slice(1)], [{ ...bars[0], session: "regular" }, ...bars.slice(1)]])
    assert.throws(() => hoursFromChart(chart(data), "IWM", cutoff));
  for (const altered of [{ ...doc, retrievedAt: session + "T21:19:59.999Z" }, { ...doc, sha256: "a".repeat(64) },
      { ...doc, retrievedAt: bell }, chart(bars, "DIA")])
    assert.throws(() => hoursFromChart(altered, "IWM", cutoff));
  assert.equal(priorHourWindow("2026-11-30T13:00:00.000Z"), null); // shortened Friday
  assert.equal(priorHourWindow(bell), null);
  assert.equal(priorHourWindow("2026-12-13T13:00:00.000Z"), null);
});

test("keeps all four equities separate from TLT, validates immutable counts, clocks and zero forecast weight", () => {
  const data = RANGE_FUNDS.map(fund => hoursFromChart(chart(bars, fund), fund, cutoff));
  data[4].before = 4;
  const all = priorHourSignals(data, cutoff);
  assert.equal(all.length, 12);
  validateMorningTape(all, cutoff);
  validatePriorHours(all, cutoff);
  validateSourceCitation(HOUR_SOURCE);
  assert.doesNotMatch(JSON.stringify(all), /base64|timeframe|volume|timestamp|low":/);
  assert.equal(all.find(s => s.id === HOUR_PREFIX + "before-MARKET")!.metrics[0].value, 0);
  assert.deepEqual(all.find(s => s.id === HOUR_PREFIX + "regular-MARKET")!.metrics.map(m => m.value), [16, 0]);
  const partial = replacePriorHours(all, data.map(r => r.fund === "DIA" ? { ...r, before: null } : r), cutoff);
  assert.equal(partial.length, 10);
  assert.equal(partial.some(s => s.id === HOUR_PREFIX + "before-MARKET"), false);
  validatePriorHours(partial, cutoff);
  assert.deepEqual(replacePriorHours(partial, [], bell), []);
  for (const s of all) {
    assert.equal(effectiveStatus(s, cutoff), "available");
    assert.equal(effectiveStatus(s, bell), "stale");
  }
  assert.throws(() => priorHourSignals([...data, data[0]], cutoff));
  assert.throws(() => priorHourSignals([{ ...data[0], first: 5 }], cutoff));
  assert.throws(() => validatePriorHours(all, cutoff, bell));
  assert.throws(() => validatePriorHours(all.slice(0, -1), cutoff));
  for (const edit of [
    (s: typeof all[number]) => { s.scores.daily = 0.7; },
    (s: typeof all[number]) => { s.directionalInstruments = ["SPY"]; },
    (s: typeof all[number]) => { s.metrics[0].value = 2; },
    (s: typeof all[number]) => { s.source.sha256 = "a".repeat(64); },
    (s: typeof all[number]) => { s.source.observedAt = cutoff; },
    (s: typeof all[number]) => { s.id = "wrong"; },
  ]) {
    const copy = structuredClone(all);
    edit(copy[0]);
    assert.throws(() => validatePriorHours(copy, cutoff));
  }
});

test("a missing primary close preserves independent charts once, isolates damage and leaves the morning study empty", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(cutoff) });
  const root = await mkdtemp(join(tmpdir(), "tdc-hours-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, ".consensus/private-sentisense");
  await mkdir(folder, { mode: 0o700, recursive: true });
  const previous = process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(() => { if (previous !== undefined) process.env.SENTISENSE_API_KEY = previous; });
  const sent: string[] = [], delays: number[] = [];
  const options = { scheduled: true, pause: async (n: number) => { delays.push(n); },
    receive: async (path: string) => {
      sent.push(path);
      assert.match(path, /timeframe=5D$/);
      if (path.includes("QQQ")) throw Error("missed chart");
      return delivery(path.includes("DIA") ? bars.slice(1) : bars);
    } };
  await writeFile(join(folder, "temporary-access.json"),
    JSON.stringify({ apiKey: "fixture", expiresAt: Date.now() / 1000 + 5000 }), { mode: 0o600 });
  await prepareReviewedMorningTape(root, options);
  assert.equal(sent.length, 0);
  await writeFile(join(folder, "credentials.json"), JSON.stringify({ apiKey: "fixture" }), { mode: 0o600 });
  const report = await prepareReviewedMorningTape(root, options);
  assert.deepEqual(sent, RANGE_FUNDS.map(f => chart(bars, f).path));
  assert.deepEqual(delays, Array(5).fill(2700));
  assert.equal(report.ready, 0);
  assert.equal(report.states.SPY, "prior_close");
  assert.deepEqual((await readMorningTape(root, cutoff)).funds, []);
  const { rows } = await readPriorHours(root, cutoff);
  assert.equal(rows.length, 4);
  assert.equal(rows.find(r => r.fund === "DIA")!.before, null);
  const snapshot = { cutoff, issuedAt: cutoff, signals: priorHourSignals(rows, cutoff) };
  await verifyPriorHours(root, snapshot);
  await prepareReviewedMorningTape(root, options);
  assert.equal(sent.length, 5);
  const file = join(folder, "intraday-review/SPY-5D-2026-12-14.json");
  const raw = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...raw, sha256: "0".repeat(64) }));
  await assert.rejects(verifyPriorHours(root, snapshot));
  const after = await readPriorHours(root, cutoff);
  assert.deepEqual(after.invalid, ["SPY"]);
  assert.equal(after.rows.length, 3);
  await prepareReviewedMorningTape(root, options);
  assert.equal(sent.length, 5);
});
