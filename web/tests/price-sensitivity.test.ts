import { strict as assert } from "node:assert";
import test from "node:test";
import { repriceTraining, type Download, type Prior } from "../lib/consensus/price-sensitivity.ts";
import { type TrainingComparison } from "../lib/consensus/family-additions.ts";

const hash = "f".repeat(64);
function fixture() {
  const entries: Download["series"] = Array.from({ length: 166 }, (_, i) =>
    [new Date(Date.UTC(2024, 0, 3 + i)).toISOString().slice(0, 10), 100, 101]);
  const pairs: Prior[] = entries.slice(1).map(([date], i) => ({
    session: { date, open: 100, close: 101 },
    before: { date: entries[i][0], open: 100, close: 101 }
  }));
  const panel: TrainingComparison = {
    fund: "IWM",
    rows: pairs.map(({ session }, i) => ({
      id: "IWM:" + session.date, engineVersion: "test", issuedAt: session.date + "T12:15:00.000Z",
      labelKnownAt: session.date + "T21:00:00.000Z", up: 1,
      features: Array.from({ length: 15 }, (_, j) => j === 3 ? Math.log(1.01) : i + j)
    }))
  };
  const download: Download = { fund: panel.fund, sha256: hash, series: entries };
  return { panel, pairs, download };
}

test("one changed close affects that outcome and only the following technical input", () => {
  const { panel, pairs, download } = fixture();
  const untouched = structuredClone(panel);
  download.series[66][2] = 100;
  const { training, counts } = repriceTraining(panel, pairs, download, hash);
  assert.deepEqual(panel, untouched);
  assert.equal(counts.changes, 1);
  assert.equal(counts.laterChanges, 1);
  assert.equal(counts.technicalChanges, 1);
  assert.equal(counts.exactOpen, 165);
  assert.equal(counts.withinClose, 164);
  assert.equal(training.rows[65].up, 0);
  assert.equal(training.rows[66].features[3], 0);
  untouched.rows[65].up = 0;
  untouched.rows[66].features[3] = 0;
  assert.deepEqual(training, untouched);
});

test("the first and last boundaries have no leakage between training and later dates", () => {
  const { panel, pairs, download } = fixture();
  download.series[0][2] = 97;
  download.series[65][2] = 99;
  download.series[165][2] = 98;
  const { counts, training } = repriceTraining(panel, pairs, download, hash);
  assert.equal(counts.changes, 2);
  assert.equal(counts.laterChanges, 1);
  assert.equal(counts.technicalChanges, 2);
  assert.equal(training.rows[0].features[3], Math.log(.97));
  assert.equal(training.rows[64].up, 0);
  assert.equal(training.rows[164].up, 0);
});

test("the reader rejects shifted, extra, missing, differently priced baseline or unpinned data", () => {
  const { panel, pairs, download } = fixture();
  for (const alter of [
    (d: Download) => { d.series[3][0] = d.series[2][0]; },
    (d: Download) => { d.series.splice(45, 1); },
    (d: Download) => { d.series.push(["2025-02-03", 100, 101]); },
    (d: Download) => { d.series[0][1] = 0; },
    (d: Download) => { d.series[9][2] = Infinity; },
    (d: Download) => { d.fund = "QQQ"; },
    (d: Download) => { d.sha256 = "1".repeat(64); }
  ]) {
    const other = structuredClone(download);
    alter(other);
    assert.throws(() => repriceTraining(panel, pairs, other, hash));
  }
  pairs[60].before.open += 1;
  assert.throws(() => repriceTraining(panel, pairs, download, hash));
});

test("opening tolerance is stricter than closing tolerance and equality is inclusive", () => {
  const { panel, pairs, download } = fixture();
  download.series[1][1] = 100.03;
  download.series[2][1] = 100.0301;
  download.series[3][2] = 101.1515;
  download.series[4][2] = 101.1516;
  const { counts } = repriceTraining(panel, pairs, download, hash);
  assert.equal(counts.withinOpen, 164);
  assert.equal(counts.withinClose, 164);
  assert.equal(counts.exactOpen, 163);
  assert.equal(counts.exactClose, 163);
});
