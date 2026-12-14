import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { earlyTradingRows, partialEarlyTrading } from "../lib/consensus/early-trading-rows.ts";
import { replaceMorningTape, tapeFund, validateMorningTape } from "../lib/consensus/morning-tape.ts";
import type { Signal, Snapshot } from "../lib/consensus/types.ts";

const archive: Snapshot = JSON.parse(readFileSync("public/consensus/2026-12-14T13-27-52-107Z.json", "utf8"));
const date = "2026-12-14";
const { signals, cutoff } = archive;
const spy = signals.find(s => s.id === "morning-tape-SPY")!;
const dia = tapeFund("DIA", [0, 0.5, 1, 98, 240, 415, 12], spy.source.retrievedAt, "b".repeat(64), cutoff);
const funds = signals.filter(s => s.id.startsWith("morning-tape-"));
const ids = (items: Signal[]) => earlyTradingRows(items, date).rows.map(x => x.fund);

test("an issued partial session shows only verified ETFs and never fills the missing equity with TLT", () => {
  const before = JSON.stringify(signals);
  validateMorningTape(signals, cutoff, archive.issuedAt);
  const result = partialEarlyTrading(signals, date, "MARKET")!;
  assert.deepEqual(result.rows.map(r => r.fund), ["SPY", "QQQ", "IWM", "TLT"]);
  assert.deepEqual(result.missing, ["DIA"]);
  for (const { row, gap, move, width, share } of result.rows) {
    assert.deepEqual([gap, move, width, share], row.metrics.slice(0, 4).map(m => m.value));
    assert.ok(signals.includes(row));
  }
  assert.equal(JSON.stringify(signals), before);
  assert.equal(partialEarlyTrading(signals, date, "SPY"), null);
  assert.equal(partialEarlyTrading(signals, date, "DIA"), null);
  assert.equal(partialEarlyTrading(signals, "2026-12-11", "MARKET"), null);
  assert.equal(partialEarlyTrading(funds, date, "MARKET"), null);
  assert.equal(partialEarlyTrading(signals.filter(s => !funds.includes(s)), date, "MARKET"), null);
});

test("full equity panels and single readings have a single rendering path", () => {
  const equities = [...funds.slice(0, 3), dia];
  for (const values of [equities, [...equities, funds[3]]]) {
    const complete = replaceMorningTape([], values, cutoff);
    assert.deepEqual(ids(complete.toReversed()), values.map(s => s.instruments[0]));
    assert.equal(partialEarlyTrading(complete, date, "MARKET"), null);
    assert.deepEqual(earlyTradingRows(complete, date).missing, []);
  }
  const singleton = replaceMorningTape([], [spy], cutoff);
  assert.deepEqual(partialEarlyTrading(singleton, date, "MARKET")?.missing, ["QQQ", "IWM", "DIA"]);
  assert.equal(partialEarlyTrading([...signals, dia], date, "MARKET"), null);
});

test("date, status, scope, metric integrity and duplicate protections apply to each ETF", () => {
  const bad: Signal[] = [
    { ...spy, family: dia.family, id: "morning-tape-SPX" },
    { ...spy, family: "rates" },
    { ...spy, instruments: ["DIA"] },
    { ...spy, instruments: ["SPY", "TLT"] },
    { ...spy, status: "stale" },
    { ...spy, metrics: spy.metrics.slice(0, 6) },
    { ...spy, metrics: spy.metrics.map((m, i) => i === 3 ? { ...m, date: "2026-12-11" } : m) },
    { ...spy, metrics: spy.metrics.map((m, i) => i === 4 ? { ...m, value: NaN } : m) },
  ];
  for (const row of bad) assert.deepEqual(ids([row, dia]), ["DIA"]);
  assert.deepEqual(ids([spy, spy, dia]), ["DIA"]);
});
