import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { checkedMonth, checkedOriginal, taiwanMonth } from "../scripts/international-history.ts";
import { extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";
import { compareOverseas, durationDirection, joinPreviousSession, overseasDates, signHits } from "../lib/consensus/international-replay.ts";

test("capture verifies original bytes, provider path, request clock and delivery type", () => {
  const url = "https://example.org/a.csv", mime = "text/csv", time = "2026-12-13T12:00:00.999Z";
  const file = {
    url, type: mime, status: 200, requestedAt: time, retrievedAt: time, date: new Date(time).toUTCString(),
    original: Buffer.from("original").toString("base64"), sha256: createHash("sha256").update("original").digest("hex")
  };
  assert.equal(checkedOriginal(file, url, mime, time).text, "original");
  for (const bad of [{ original: file.original + "=" }, { url: url + "?bad" }, { status: 206 }, { type: "text/plain" }, { sha256: "" },
  { requestedAt: "2026-12-13T12:00:01.000Z" }, { date: "invalid" }, { extra: true }])
    assert.throws(() => checkedOriginal({ ...file, ...bad }, url, mime, time));
  assert.throws(() => checkedOriginal(file, url, mime, "2026-12-13T12:00:00.000Z"));
});

const days = ["02", "03", "04", "05", "06", "09", "10", "11", "12", "13"];
const title = "發行量加權股價報酬指數";
const total = "日　期," + title + "\n" + days.map((day, i) => "11511" + day + "," + (99 - i) + ".00\n").join("");
const reference = "日期,開盤指數,最高指數,最低指數,收盤指數\n" + days.map((day, i) =>
  "11511" + day + "," + [100 + i, 102 + i, 99 + i, 101 + i].map(v => v + ".00").join(",") + "\n").join("");
const prior = "日　期," + title + "\n1151030,100.00\n";
const report = "日期,指數/報酬指數,收盤指數,漲跌(+/-),漲跌點數,漲跌百分比(%),特殊處理註記\n1151102," + title + ",99.00,-,1.00,-1.00,\n";

test("Taiwan monthly price and return dates agree while only the distribution-inclusive close determines direction", () => {
  const values = checkedMonth("2026-11", reference, total, prior, report);
  assert.equal(values.length, 10);
  assert.deepEqual(values[0], { date: "2026-11-02", from: "2026-10-30", sign: -1 });
  assert.ok(values.every(row => row.sign === -1));
  assert.throws(() => checkedMonth("2026-11", reference, total.replace("1151113", "1151116"), prior, report), /calendars/);
  assert.throws(() => checkedMonth("2026-11", reference, total, prior, report.replace("-1.00", "-1.02")), /disagree/);
  assert.throws(() => checkedMonth("2026-11", reference, total, prior.replace("100.00", "101.00"), report));
  assert.throws(() => taiwanMonth(total, "2025-11", 1));
  assert.throws(() => taiwanMonth(total.replace("1151109", "1151106"), "2026-11", 1));
  assert.throws(() => taiwanMonth(total.replace("1151109", "1151108"), "2026-11", 1));
});

const january = (d: number) => "2022-01-" + String(d).padStart(2, "0");
const tw = (day: number, from: number, sign: number) => ({ date: january(day), from: january(from), sign });
const de = (day: number, twenty: number, thirty: number) => ({ date: january(day), twenty, thirty });
const taiwan = [tw(5, 4, -1), tw(7, 5, 1), tw(10, 7, -1)];
const germany = [de(3, 330, 300), de(4, 300, 320), de(5, 301, 319), de(6, 300, 320)];
const price = (day: number, close = 100) => ({ ...extendedResearchSession(january(day))!, open: 100, close });
const pair = () => overseasDates({ taiwan, germany });

test("pairing preserves each market's exact calendar when Germany, Taiwan or the US is closed", () => {
  const { rows, excluded, coverage } = pair();
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(x => [x.session, x.taiwan, x.germany]), [[january(5), -1, 1], [january(7), 1, 0]]);
  assert.equal(rows[0].issuedAt, january(5) + "T13:00:00.000Z");
  assert.equal(rows[1].taiwanPrior, january(5));
  assert.equal(rows[1].prior, january(6));
  assert.deepEqual(excluded.slice(0, 4).map(x => x.reason), ["calendar", "calendar", "taiwan", "germany"]);
  assert.deepEqual([coverage.twMatches, coverage.deMatches, coverage.paired], [3, 3, 2]);
  assert.equal(coverage.openings, coverage.calendar + coverage.taiwan + coverage.germany + coverage.paired);
  for (const date of ["2022-11-25", "2022-11-28", "2022-11-29"])
    assert.equal(excluded.find(x => x.session === date)?.reason, "calendar");
  assert.equal(excluded.some(x => x.session === "2022-11-24"), false);
  assert.throws(() => overseasDates({ taiwan: [...taiwan, taiwan[0]], germany }));
  assert.throws(() => overseasDates({ taiwan: [taiwan[0], tw(7, 4, 1)], germany }));
  assert.throws(() => overseasDates({ taiwan, germany: germany.slice().reverse() }));
  assert.equal(durationDirection(de(1, -20, 30), de(2, -19, 32)), -1);
  assert.throws(() => durationDirection(de(1, 1.5, 2), de(2, 3, 4)));
});

test("US changes end before each decision and target direction comes only from that session", () => {
  const { rows } = pair(), prices = [price(4, 101), price(5, 98), price(6, 100), price(7, 100)];
  const spy = joinPreviousSession("SPY", rows, prices);
  const tlt = joinPreviousSession("TLT", rows, prices);
  assert.deepEqual(spy.map(x => x.features), [[1, -1], [0, 1]]);
  assert.deepEqual(tlt.map(x => x.features), [[1, 1], [0, 0]]);
  assert.deepEqual(spy.map(x => x.up), [0, 0]);
  assert.deepEqual(signHits(spy, 0), { trials: 1, neutral: 1, correct: 0, alwaysUp: 0 });
  assert.deepEqual(signHits(spy, 1), { trials: 2, neutral: 0, correct: 1, alwaysUp: 0 });
  assert.throws(() => compareOverseas("SPY", spy), /Incomplete/);
  assert.throws(() => joinPreviousSession("SPY", rows, prices.slice(1)), /domestic session/);
  assert.throws(() => joinPreviousSession("SPY", rows, [...prices, prices[0]]));
  assert.throws(() => joinPreviousSession("SPY", rows, [{ ...prices[0], openAt: prices[1].openAt }, ...prices.slice(1)]));
  for (const bad of [{ issuedAt: prices[1].openAt }, { prior: january(3) }, { taiwanPrior: january(5) }, { before: january(2) },
  { germany: 2 }, { labelKnownAt: prices[0].closeAt }])
    assert.throws(() => joinPreviousSession("SPY", [{ ...rows[0], ...bad }], prices));
  assert.throws(() => joinPreviousSession("SPY", [...rows].reverse(), prices));
});
