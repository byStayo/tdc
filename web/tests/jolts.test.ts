import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseJolts, previousJoltsPeriod } from "../lib/consensus/jolts.ts";
import { joltsLinks } from "../lib/consensus/jolts-originals.ts";
import { extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";
import { buildJoltsCohort, joltsIntervals } from "../scripts/research-jolts-iwm.ts";

const index = '<li><a href="/news.release/archives/jolts_12012026.htm">October 2026</a></li>';
const link = joltsLinks(index)[0];
const caption = "For release 10:00 a.m. (EST) Tuesday, December 1, 2026 JOB OPENINGS AND LABOR TURNOVER &mdash; OCTOBER 2026";
const axis = "Oct. 2025 July 2026 Aug. 2026 Sept. 2026 Oct. 2026 (p) Change from: Sept. 2026 - Oct. 2026 (p)";
function table(what: string, row: string) {
  return "<table><caption>Table " + what + " levels and rates by industry and region, seasonally adjusted (1)</caption>" +
    "<th>Industry and region Levels (in thousands) Rates (2) " + axis + " " + axis + "</th>" +
    "<tr><th>Total</th><td>" + row + "</td></tr><tr>INDUSTRY Total private</tr></table>";
}
const body = caption + table("1. Job openings", "7,100 7,100 7,000 7,500 7,700 200 4.3 4.4 4.3 4.5 4.6 0.1") +
  table("2. Hires", "5,100 5,100 5,200 5,400 5,300 -100 3.3 3.2 3.3 3.4 3.4 0.0");
test("BLS totals, periods, rates, printed differences and EST clock all bind to this original", () => {
  const record = parseJolts(body, link);
  assert.equal(record.publishedAt, "2026-12-01T15:00:00.000Z");
  assert.equal(previousJoltsPeriod("2026-01"), "2025-12");
  assert.deepEqual(record.hires, { current: 5300, prior: 5400, currentRate: 3.4, priorRate: 3.4 });
  assert.deepEqual(record.openings, { current: 7700, prior: 7500, currentRate: 4.6, priorRate: 4.5 });
  for (const [original, change] of [
    ["(EST)", "(EDT)"], ["Tuesday", "Friday"], ["10:00", "09:59"], ["OCTOBER", "NOVEMBER"],
    ["Sept.", "Aug."], ["7,700", "7,701"], ["4.6", "4.8"], ["-100", "100"],
    ["Total", "Total private"], ["seasonally adjusted", "not seasonally adjusted"], ["5,300", "0"],
    ["Change from:", "change"], ["thousands", "hundreds"], ["Hires", "Quits"],
  ]) assert.throws(() => parseJolts(body.replace(original, change), link), original);
  assert.throws(() => parseJolts(body + body, link));
  assert.throws(() => parseJolts(body + " ".repeat(2000) + "x ".repeat(2100) +
    "BLS identified errors in this series.", link), /Correction/);
  assert.throws(() => parseJolts(body, { ...link, period: "2026-12" }), /Contradictory/);
  assert.throws(() => joltsLinks(index + index));
});

test("plain text columns and new-year rollover are checked independently", () => {
  const older = joltsLinks('<li>January 2010 (<a href="/news.release/archives/jolts_03112010.htm">HTML</a>)')[0];
  const text = "For release: 10:00 A.M. EST Media contact: 691-5902 Thursday, March 11,2010 JOB OPENINGS AND LABOR TURNOVER: JANUARY 2010 " +
    ["1. Job openings", "2. Hires"].map(what => "Table " + what + " levels (1) and rates (2) by industry and region, seasonally adjusted Levels (3) (in thousands) Rates Industry and region Jan. Dec. Jan. Jan. Dec. Jan. 2009 2009 2010p 2009 2009 2010p Total (4) ....... 1,001 1,020 1,022 1.0 1.1 1.1 INDUSTRY Total private").join(" ");
  assert.equal(parseJolts(text, older).hires.prior, 1020);
  assert.throws(() => parseJolts(text.replace("2009 2009", "2009 2010"), older));
});

test("next regular session, overlap, duplicate, early close and holiday exclusions are fixed before prices", () => {
  const record = parseJolts(body, link);
  const make = (day: string) => ({ ...record, day, period: previousJoltsPeriod(day.slice(0, 7)), publishedAt: day + "T15:00:00.000Z" });
  const first = make("2021-01-15");
  const run = (data: typeof first[]) => buildJoltsCohort(data, new Set(["2021-02-02"]),
    new Set(["2021-03-02"]), extendedResearchSession);
  const result = run([first, make("2021-02-01"), make("2021-03-01"), make("2021-11-24")]);
  assert.deepEqual(result.rows.map(r => r.day), ["2021-01-19"]);
  assert.equal(result.rows[0].issuedAt, "2021-01-19T12:48:00.000Z");
  assert.ok(result.rows[0].features[0] < 0 && result.rows[0].features[1] > 0);
  assert.deepEqual(result.excluded.map(e => e.reason), ["dol", "h6", "short_session"]);
  assert.equal(run([first, first]).rows.length, 0);
  assert.throws(() => run([make("2021-12-31")]));
});

test("moving blocks preserve the same draws across all three comparisons", () => {
  const sample = Array.from({ length: 29 }, (_, i): [number, number, number] => [i / 64, i / 32, -0.5]);
  const bounds = joltsIntervals(sample);
  assert.equal(bounds[0].mean * 2, bounds[1].mean);
  assert.equal(bounds[0].correctedLower * 2, bounds[1].correctedLower);
  assert.equal(bounds[2].correctedLower, -0.5);
  assert.ok(bounds[0].correctedLower < bounds[0].mean);
  assert.throws(() => joltsIntervals(sample.slice(0, 19)));
});
