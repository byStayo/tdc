import test from "node:test";
import assert from "node:assert/strict";
import { compareInventory } from "../scripts/compare-sec-sales.ts";
import { type OriginalNotice } from "../lib/sec-form144-editorial.ts";

const cik = "0000000042", start = "2026-12-01", end = "2026-12-11T12:00:00.000Z";
const date = "2026-12-07", acceptedAt = "2026-12-07T20:05:00.000Z";
const accession = "0000000007-26-000001";
const original: OriginalNotice = {
  ticker: "FAKE", cik, accession, filingDate: date, acceptedAt, noticeDate: date, planAdoptionDates: [],
  source: {
    url: "https://www.sec.gov/Archives/edgar/data/42/000000000726000001/notice.xml",
    retrievedAt: "2026-12-11T12:01:00.000Z", sha256: "b".repeat(64)
  },
  proposals: [{ security: "Common", approxSaleDate: date, shares: 100, marketValue: 3600 }],
};
const recent = () => ({
  form: ["4", "4", "144", "4", "4/A"],
  accessionNumber: ["0000000007-26-000003", "0000000007-26-000002", accession, "0000000008-26-000002", "0000000007-26-000000"],
  acceptanceDateTime: [end, "2026-12-09T10:00:00.000Z", acceptedAt, "2026-12-10T20:00:00.000Z", "2026-11-25T12:00:00.000Z"],
  filingDate: ["2026-12-11", "2026-12-09", date, "2026-12-10", "2026-11-25"],
  reportDate: [date, "2026-12-06", "", "2026-12-08", "2026-11-22"],
  primaryDocument: ["late.xml", "xslF345X05/f4.xml", "xsl144X01/notice.xml", "other.xml", "earlier.xml"],
});
const select = (r: ReturnType<typeof recent>, items = [original]) => compareInventory(r, cik, items, start, end);

test("Form 4 availability uses EDGAR acceptance and a possible sale day inside the report", () => {
  const result = select(recent());
  assert.equal(result.filings.length, 1);
  assert.equal(result.filings[0].url, "https://www.sec.gov/Archives/edgar/data/42/000000000726000002/f4.xml");
  assert.equal(result.amended, false);
});

test("an in-window amendment requires review even without an exact transaction link", () => {
  for (const form of ["4/A", "144/A"]) {
    const r = recent();
    r.form[3] = form;
    assert.equal(select(r).amended, true);
  }
});

test("reject missing, duplicated and changed disclosure records", () => {
  assert.throws(() => select(recent(), []));
  assert.throws(() => select(recent(), [original, original]));
  assert.throws(() => select(recent(), [{ ...original, acceptedAt: "2026-12-07T22:00:00.000Z" }]));
  for (const [key, value] of [["primaryDocument", "../f4.xml"], ["reportDate", "2026-12-32"],
  ["accessionNumber", accession], ["acceptanceDateTime", "today"]] as const) {
    const r = recent();
    r[key][1] = value;
    assert.throws(() => select(r));
  }
});

test("refuse a truncated submissions history or uneven columns", () => {
  const r = recent();
  r.filingDate.pop();
  assert.throws(() => select(r));
  r.filingDate.push(start);
  assert.throws(() => select(r));
});
