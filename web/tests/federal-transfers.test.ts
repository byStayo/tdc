import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { calculateConsensus, effectiveStatus } from "../lib/consensus/engine.ts";
import {
  collectFederalTransfers, federalSourceIndex, loadFederalTransfers,
  verifiedTransferAmounts, verifyFederalTransfers, verifyFederalOcr
} from "../lib/consensus/federal-transfer-source.ts";
import { federalMinutesURL, FEDERAL_RETIREMENT_INDEX } from "../lib/consensus/federal-transfer-url.ts";
import { federalTransferSignal, transferMonths, validateFederalTransfers } from "../lib/consensus/federal-transfers.ts";
import { safeURL } from "../lib/consensus/public-source.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";

const path = (m: number) => new URL(federalMinutesURL(2026, m)).pathname;
const link = (m: number) => `<a href="${path(m)}">Minutes</a>`;
const directory = 'Most recent board meeting minutes: <a href="' + path(10) +
  '"><button class="press">2026Oct.pdf</button></a> Updated: November 30, 2026</p>' +
  [10, 9, 8, 7].map(link).join("");
const report = "https://www.frtib.gov/pdf/minutes/2026/Oct/att2-FRTIB%20Investment%20Program%20Review%20September%202026.pdf";
const retrievedAt = "2026-12-14T12:00:00.000Z", now = "2026-12-14T13:00:00.000Z";
const stamp = { report, retrievedAt, updated: "2026-11-30", sha256: "a".repeat(64) };
const rows = [
  { date: "2026-07-31", large: -20, remaining: 12 },
  { date: "2026-08-31", large: 10, remaining: -10 },
  { date: "2026-09-30", large: 24, remaining: -20 }
];
const good = () => federalTransferSignal(rows, stamp, now);

test("identify exactly the last three reviewed transfer months and handle year boundaries", () => {
  assert.deepEqual(federalSourceIndex(directory, now), {
    updated: stamp.updated,
    entries: rows.map(({ date }, i) => ({ date, url: federalMinutesURL(2026, i + 8) }))
  });
  assert.deepEqual(transferMonths("2028-02-29"), ["2027-12-31", "2028-01-31", "2028-02-29"]);
  assert.throws(() => transferMonths("2028-02-28"));
  assert.throws(() => federalMinutesURL(2027, 13));
  for (const changed of [
    directory.replace(link(9), ""), directory.replace(link(10), link(11)),
    directory.replace(link(9), link(8)), directory + link(10), directory + link(11),
    directory + directory, directory.replace("30,", "31,"), directory.replace("November", "December"),
    directory.replace("2026Oct.pdf</button>", "2026Sept.pdf</button>")
  ]) assert.throws(() => federalSourceIndex(changed, now));
});

test("limit captures to the board and cite the staff attachment only", () => {
  for (const url of [FEDERAL_RETIREMENT_INDEX, federalMinutesURL(2026, 10)]) {
    assert.equal(safeURL(url), url);
    assert.throws(() => validateSourceCitation(url));
  }
  assert.equal(safeURL(report), report);
  validateSourceCitation(report);
  for (const changed of [report + "?a=b", report + "#page=1", report.replace("www.", ""),
  report.replace("Program", "Report"), report.replace("Oct/", "Tmp/"),
  report.replace("/att2-", "/att2-%2F"), report.replace("https:", "http:")]) {
    assert.throws(() => safeURL(changed));
    assert.throws(() => validateSourceCitation(changed));
  }
});

test("require all seven reported groups, including the mutual fund window", () => {
  const groups = [50, 20, -130, 40, 15, 2, 3];
  assert.deepEqual(verifiedTransferAmounts(groups), { large: -130, remaining: 40 });
  assert.deepEqual(verifiedTransferAmounts([...groups.slice(0, 6), 0]), { large: -130, remaining: 40 });
  for (const failed of [groups.slice(0, 6), [...groups, 0], [...groups.slice(0, 6), 7],
  [...groups.slice(0, 6), 1.25], [1e8, -1e8, 0, 0, 0, 0, 0]])
    assert.throws(() => verifiedTransferAmounts(failed));
});

test("retail observations describe direct switches in one plan and cannot add votes", () => {
  const signal = good();
  validateFederalTransfers([signal], now);
  validateFederalTransfers([], now);
  assert.equal(signal.source.releasedAt, null);
  assert.equal(signal.source.observedAt, "2026-09-30");
  assert.equal(signal.source.vintageAt, stamp.updated);
  assert.deepEqual(signal.series.map(r => r.value), [-8, 0, 4]);
  assert.match(signal.summary, /net outflows of \$4 million over three months/);
  assert.equal(effectiveStatus(signal, now), "available");
  assert.equal(effectiveStatus(signal, "2027-01-04T12:00:00.000Z"), "stale");
  for (const horizon of ["daily", "weekly", "monthly"] as const) {
    const market = calculateConsensus([signal], "MARKET", horizon, now);
    assert.equal(market.families.find(f => f.id === "retail")?.available, 1);
    assert.equal(market.directionalCoverage, 0);
    for (const fund of ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const)
      assert.deepEqual(calculateConsensus([signal], fund, horizon, now), calculateConsensus([], fund, horizon, now));
  }
});

test("any date, provenance, scope or total inconsistency prevents publication", () => {
  assert.throws(() => validateFederalTransfers([good(), good()], now));
  for (const changed of [{ report: report.replace("September", "August") }, { report: report.replace("Oct", "Nov") },
  { updated: "2026-12-15" }, { retrievedAt: "2026-12-13T23:12:30.000Z" },
  { retrievedAt: "2026-12-14T14:00:00.000Z" }, { sha256: "0" }])
    assert.throws(() => federalTransferSignal(rows, { ...stamp, ...changed }, now));
  const later = "2027-01-04T12:00:00.000Z";
  assert.throws(() => federalTransferSignal(rows, { ...stamp, retrievedAt: later }, later));
  assert.throws(() => federalTransferSignal([rows[0], rows[0], rows[2]], stamp, now));
  const a = good(), b = good(), c = good(), d = good();
  a.series[0].value++;
  b.metrics[7].value++;
  c.scores.daily = 1;
  d.instruments.push("TLT");
  for (const r of [a, b, c, d]) assert.throws(() => validateFederalTransfers([r], now));
});

test("a plausible scan receipt cannot substitute an unreviewed set of words or pixels", () => {
  const example = {document:"3185db0c9bad1bbbb513c1fe11b0fec8713ad65e3351a1d7acd8d0e113d32b9b",
    page:12, raster:"e847879c1864f37f9c84c17cf4bc3994ee6fc40614ddef0beef3abf5bbfc9815", tsv:"RElGRkVSRU5U"};
  for (const receipt of [example, {...example, extra:true}, {...example, page:11}, {...example, tsv:""}])
    assert.throws(() => verifyFederalOcr(receipt));
});

test("an incomplete board directory leaves no publishable reading or substitute", async () => {
  const root = await mkdtemp(join(tmpdir(), "board-replay-"));
  try {
    let n = 0;
    await assert.rejects(collectFederalTransfers(root, async url => {
      n++;
      assert.equal(url, FEDERAL_RETIREMENT_INDEX);
      return new Response("<html>offline</html>", { headers: { "Content-Type": "text/html" } });
    }));
    assert.equal(n, 1);
    assert.equal(await loadFederalTransfers(root, now), null);
    await assert.rejects(verifyFederalTransfers(root, [good()], now));
  } finally { await rm(root, { recursive: true, force: true }); }
});
