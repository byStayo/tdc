import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { collectEuroEquity, loadEuroEquity, preserveEuroEquity, replayEuroEquity, verifyEuroEquity } from "../lib/consensus/ecb-private-source.ts";
import { validateEuroEquity } from "../lib/consensus/ecb-private-equity.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";

const clock = "2026-12-14T11:01:00.000Z";
const tag = "2026-11-16T09:00:00.000Z";
const route = "https://data-api.ecb.europa.eu/service/data/IVF/Q.U2.N.TP.A51+L30.A.0+2+3+4.US+Z5.0000.Z01.E?lastNObservations=4&format=";
const base = "Investment fund shares/units issued by Private equity funds, ";
const dim = "FREQ,REF_AREA,ADJUSTMENT,IVF_REP_SECTOR,IVF_ITEM,MATURITY_ORIG,DATA_TYPE,COUNT_AREA,BS_COUNT_SECTOR,CURRENCY_TRANS,BS_SUFFIX".split(",");
const tags = "TIME_FORMAT,COLLECTION,COMPILING_ORG,DISS_ORG,DOM_SER_IDS,PUBL_MU,PUBL_PUBLIC,UNIT_INDEX_BASE,UNIT_PRICE_BASE,AGG_EQUN,COMPILATION,COVERAGE,DECIMALS,SOURCE_AGENCY,SOURCE_DETAIL,TITLE,TITLE_COMPL,UNIT,UNIT_MULT".split(",");
const keys = "OBS_STATUS,OBS_CONF,OBS_PRE_BREAK,OBS_COM".split(",");
const codes = ["0", "2", "3", "4", "4"], titles = ["net issues", "gross issues", "redemptions", "transactions"].map(x => base + x)
  .concat("Quoted shares excluding investment fund and MMF shares/units held by Private equity funds vis-a-vis US, transactions");

function document(format: string, text: string) {
  return { url: route + format, text, retrievedAt: clock, modified: tag, sha256: createHash("sha256").update(text).digest("hex") };
}
function delivery(net = 20, extra = 0) {
  const months = ["2025-Q4", "2026-Q1", "2026-Q2", "2026-Q3"];
  const encode = (list: string[], rows: string[][]) => list.map((id, i) => {
    const items = Array.from(new Set(rows.map(v => v[i]))).filter(Boolean);
    return { id, values: items.map(value => id.startsWith("TITLE") ? { name: value } : { id: value }) };
  });
  const attrs = titles.map((name, i) => {
    const data = Array<string>(tags.length).fill("");
    data[0] = "P3M"; data[1] = i === 1 || i === 2 ? "S" : "E"; data[12] = "0";
    data[15] = name; data[16] = "Investment funds o/w Private equity funds"; data[17] = "EUR"; data[18] = "6";
    return data;
  });
  const seriesDims = codes.map((code, i) => ["Q", "U2", "N", "TP", i === 4 ? "A51" : "L30", "A", code, i === 4 ? "US" : "Z5", "0000", "Z01", "E"]);
  const statuses = months.map((_, i) => [i === 3 ? "P" : "A", "F", "", ""]);
  const dims = encode(dim, seriesDims), seriesTags = encode(tags, attrs), flags = encode(keys, statuses);
  const times = months.map((id, i) => ({
    id, name: id, start: new Date(Date.UTC(2025, 9 + 3 * i, 1)).toISOString().replace("Z", "+00:00"),
    end: new Date(Date.UTC(2025, 12 + 3 * i, 1) - 1).toISOString().replace("Z", "+00:00")
  }));
  function vector(row: string[], parts: typeof dims) {
    return row.map((s, i) => s ? parts[i].values.findIndex(v => ("id" in v ? v.id : v.name) === s) : null);
  }
  const csv = [["KEY", ...dim, "TIME_PERIOD", "OBS_VALUE", ...keys, ...tags].join(",")];
  const series = Object.fromEntries(seriesDims.map((row, i) => {
    const observations = months.map((month, j) => {
      const value = [net, 100, 80, 430 + extra, -81][i];
      const items = [["IVF", ...row].join("."), ...row, month, String(value), ...statuses[j], ...attrs[i]];
      csv.push(items.map(v => v.includes(",") ? JSON.stringify(v) : v).join(","));
      return [j, [value, ...vector(statuses[j], flags)]];
    });
    return [vector(row, dims).join(":"), { attributes: vector(attrs[i], seriesTags), observations: Object.fromEntries(observations) }];
  }));
  const data = {
    header: { sender: { id: "ECB" }, test: false, prepared: clock },
    dataSets: [{ action: "Replace", validFrom: clock, series }],
    structure: {
      name: "Investment Funds Balance Sheet Statistics",
      dimensions: { series: dims, observation: [{ id: "TIME_PERIOD", values: times }] },
      attributes: { series: seriesTags, observation: flags }
    }
  };
  return { schema: 1 as const, csv: document("csvdata", csv.join("\r\n")), sdmx: document("jsondata", JSON.stringify(data)) };
}

test("ECB net issues, share transactions and US quoted equity are distinct and contribute no forecast", () => {
  const signal = replayEuroEquity(delivery(), clock);
  validateSourceCitation(signal.source.url);
  validateEuroEquity([signal], clock);
  assert.equal(signal.family, "capital");
  assert.deepEqual(signal.directionalInstruments, []);
  assert.deepEqual(Object.values(signal.scores), [null, null, null]);
  assert.deepEqual(signal.metrics.slice(0, 4).map(r => r.value), [20, 100, 80, -81]);
  assert.equal(signal.source.releasedAt, null);
  assert.equal(signal.source.vintageAt, tag);
  assert.equal(signal.source.observedAt, "2026-09-30");
  assert.match(signal.summary, /provisional/);
  assert.match(signal.summary, /net sellers/);
  assert.deepEqual(replayEuroEquity(delivery(20, 9), clock).series, signal.series);
});

test("reject the wrong measure, metadata, time, hash or duplicate before using a quarter", () => {
  const r = delivery();
  for (const [before, after] of [["EUR", "USD"], ["0,Z5", "4,Z5"], ["20,A,F", "21,A,F"], ["A,F", "A,C"], ["2026-Q1", "2025-Q4"]]) {
    const text = r.csv.text.replace(before, after);
    assert.notEqual(text, r.csv.text);
    assert.throws(() => replayEuroEquity({ ...r, csv: document("csvdata", text) }, clock));
  }
  assert.throws(() => replayEuroEquity(delivery(20.4), clock), /redemptions/);
  assert.throws(() => replayEuroEquity({ ...r, csv: { ...r.csv, url: r.sdmx.url } }, clock));
  assert.throws(() => replayEuroEquity({ ...r, sdmx: { ...r.sdmx, text: r.sdmx.text + " " } }, clock));
  assert.throws(() => replayEuroEquity({ ...r, csv: { ...r.csv, modified: "2026-11-16T08:00:00.000Z" } }, clock));
  assert.throws(() => replayEuroEquity(r, "2026-12-14T11:00:59.999Z"));
  assert.throws(() => replayEuroEquity(r, "2027-03-20T12:00:00.000Z"));
  const row = replayEuroEquity(r, clock);
  assert.throws(() => validateEuroEquity([row, row], clock));
  assert.throws(() => validateEuroEquity([{ ...row, directionalInstruments: ["SPY"] }], clock));
  assert.throws(() => validateEuroEquity([{ ...row, summary: row.summary.replace("provisional", "final") }], clock));
});

test("never take a single response, a substitute series or a mismatched quarter", () => {
  const r = delivery();
  for (const text of [r.sdmx.text.replace("2026-Q2", "2026-Q3"), r.sdmx.text.replace("EUR", "USD"),
  r.sdmx.text.replace('"test":false', '"test":true'), r.sdmx.text.replace('"A51"', '"A52"'),
  r.sdmx.text.replace('"F"', '"C"'), r.sdmx.text.replace('"FREQ"', '"X"')]) {
    assert.notEqual(text, r.sdmx.text);
    assert.throws(() => replayEuroEquity({ ...r, sdmx: document("jsondata", text) }, clock));
  }
});

test("refuse a non-data page without a second request and leave no receipt", async () => {
  const root = await mkdtemp(join(tmpdir(), "ecb-source-"));
  try {
    let calls = 0;
    await assert.rejects(collectEuroEquity(root, async () => { calls++; return new Response("<html/>", { headers: { "Content-Type": "text/html" } }); }));
    assert.equal(calls, 1);
    assert.equal(await loadEuroEquity(root, clock), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a morning fetch is immutable, replays offline and cannot supply the next New York day", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(clock) });
  const root = await mkdtemp(join(tmpdir(), "ecb-issuance-"));
  try {
    const r = delivery();
    const urls: string[] = [];
    const signal = await collectEuroEquity(root, async url => {
      urls.push(url);
      const csv = url === r.csv.url;
      return new Response(csv ? r.csv.text : r.sdmx.text, {
        headers: {
          "Content-Type": csv ? "text/csv" : "application/vnd.sdmx.data+json;version=1.0.0",
          "Last-Modified": new Date(tag).toUTCString()
        }
      });
    });
    assert.deepEqual(urls, [r.csv.url, r.sdmx.url]);
    assert.deepEqual(await collectEuroEquity(root, async () => { throw Error("unexpected refetch"); }), signal);
    assert.deepEqual(await loadEuroEquity(root, clock), signal);
    assert.equal(await loadEuroEquity(root, "2026-12-14T11:00:59.999Z"), null);
    assert.equal(await loadEuroEquity(root, "2026-12-15T05:00:00.000Z"), null);
    await verifyEuroEquity(root, [signal], clock);
    await assert.rejects(preserveEuroEquity(root, r), /Duplicate/);
    const dir = join(root, ".consensus/private-ecb-equity");
    const files = await readdir(dir);
    assert.equal(files.length, 1);
    const path = join(dir, files[0]);
    assert.equal((await stat(path)).mode & 0o077, 0);
    await writeFile(path, JSON.stringify({ value: r, sha256: "f".repeat(64) }));
    await assert.rejects(verifyEuroEquity(root, [signal], clock));
  } finally { t.mock.timers.reset(); await rm(root, { recursive: true, force: true }); }
});
