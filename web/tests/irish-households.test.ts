import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { safeURL, type Fetcher } from "../lib/consensus/public-source.ts";
import { IRISH_URL, irishSignal, validateIrishHouseholds } from "../lib/consensus/irish-households.ts";
import {
  collectIrishHouseholds, irishRelease, loadIrishHouseholds, verifyIrishHouseholds,
} from "../lib/consensus/irish-household-source.ts";
import { verifyCollectedSources } from "../lib/consensus/history.ts";
import { calculateConsensus } from "../lib/consensus/engines/v2.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const book = "https://www.centralbank.ie/docs/default-source/statistics/data-and-analysis/securities-statistics/" +
  "securities-issues-and-holding-data/securities-holdings-statistics.xlsx?sfvrsn=56ec9e1d_20";
const html = (url = book) => '<h2>Other releases</h2><h2><strong>Highlights &ndash; Q2 2026</strong><br /></h2>' +
  '<h4>Publication Date: 24 September 2026<strong></strong><br /></h4><a href="' + url + '">Data</a>';
const at = "2026-12-14T02:00:00.000Z";
const stamp = { releasedAt: "2026-09-24", retrievedAt: at, sha256: "b".repeat(64) };
const dates = ["2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30"];
const amounts = dates.map((date, i) => ({ date, listed: 30 + i, worldwide: 100 }));

test("the official page pins the quarter, actual release date and versioned workbook", () => {
  validateSourceCitation(IRISH_URL);
  assert.equal(safeURL(IRISH_URL), IRISH_URL);
  assert.equal(safeURL(book), book);
  assert.deepEqual(irishRelease(html(book.replace("https://www.centralbank.ie", ""))), {
    url: book, releasedAt: stamp.releasedAt, observedAt: dates[3], revision: 20,
  });
  for (const url of [book + "&key=other", book.replace("www.", ""), book.replace("56ec9e1d", "other"),
  book.replace("ie/", "ie.example.org/"), book.replace("https:", "http:"), book + "#partial"]) {
    assert.throws(() => safeURL(url));
    assert.throws(() => irishRelease(html(url)));
    assert.throws(() => validateSourceCitation(url));
  }
  for (const page of [html() + html(), html().replace("24", "32"), html().replace("Q2", "Q4"),
  html().replace("Publication Date", "Expected"), html().replace("Q2", "Q5")])
    assert.throws(() => irishRelease(page));
});

test("use same-vintage market values only, separate from retail orders and directional scoring", () => {
  const row = irishSignal(amounts, stamp, at);
  validateIrishHouseholds([row], at);
  assert.deepEqual(row.series.map(p => p.value), [30, 31, 32, 33]);
  assert.deepEqual(row.directionalInstruments, []);
  assert.match(row.source.attribution, /Contains Irish Public Sector Information/);
  assert.equal(calculateConsensus([row], "MARKET", "daily", at).families.find(f => f.id === "retail")?.score, null);
  const changed = structuredClone(row);
  changed.metrics[1].value++;
  assert.throws(() => validateIrishHouseholds([changed], at));
  assert.throws(() => validateIrishHouseholds([row, row], at));
  assert.throws(() => irishSignal([...amounts].reverse(), stamp, at));
  assert.throws(() => irishSignal(amounts, { ...stamp, retrievedAt: "2026-09-25T03:59:59.999Z" }, at));
  assert.throws(() => irishSignal(amounts, stamp, "2027-01-02T12:00:00.000Z"));
  assert.throws(() => irishSignal(amounts, stamp, "2026-12-14T01:59:59.999Z"));
});

test("collect once per revision, confirm the release, lock the issue to the native table and respect the cutoff", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-irish-release-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  t.mock.timers.enable({ apis: ["Date"], now: new Date(at) });
  const body = execFileSync("python3", ["-B", "tests/test_irish_holdings.py", "--fixture"]);
  const calls: string[] = [];
  let url = book;
  const fetcher: Fetcher = async path => {
    calls.push(path);
    if (path === IRISH_URL) return new Response(html(url));
    assert.equal(path, url);
    return new Response(new Uint8Array(body));
  };
  const original = await collectIrishHouseholds(root, fetcher);
  assert.deepEqual(calls, [IRISH_URL, book, IRISH_URL]);
  assert.equal(original.series.at(-1)?.value, 30);
  assert.equal(await loadIrishHouseholds(root, "2026-12-14T01:59:59.999Z"), null);
  assert.deepEqual(await collectIrishHouseholds(root, fetcher), original);
  assert.deepEqual(calls.slice(3), [IRISH_URL]);
  t.mock.timers.tick(1000);
  url = book.replace("_20", "_21");
  const later = new Date().toISOString();
  const revised = await collectIrishHouseholds(root, fetcher);
  assert.notEqual(revised.source.sha256, original.source.sha256);
  assert.deepEqual(await loadIrishHouseholds(root, at), original);
  await assert.rejects(verifyIrishHouseholds(root, [original], later), /original workbook/);
  const snapshot: Snapshot = {
    issuedAt: later, cutoff: later, id: later.replace(/[:.]/g, "-"), engineVersion: "consensus-rules-2.0.0",
    schemaVersion: 1, origin: "prospective", signals: [revised], catalysts: [], collectionErrors: [], sourcesAttempted: 1
  };
  await verifyCollectedSources(root, snapshot);
  await assert.rejects(collectIrishHouseholds(root, async () => new Response(html())), /backwards/);
  const path = join(root, ".consensus/private-irish-household-v1/2026-06-30_2026-09-24_000021.json");
  assert.equal((await stat(path)).mode & 0o077, 0);
  const receipt = JSON.parse(await readFile(path, "utf8"));
  receipt.evidence.book.base64 = receipt.evidence.book.base64.slice(20);
  await writeFile(path, JSON.stringify(receipt));
  await assert.rejects(verifyCollectedSources(root, snapshot), /changed/);
});

test("a source revision during collection never seals an ambiguous workbook", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-irish-revision-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  t.mock.timers.enable({ apis: ["Date"], now: new Date(at) });
  let pages = 0;
  await assert.rejects(collectIrishHouseholds(root, async path => path === book ? new Response("not used") :
    new Response(++pages === 1 ? html() : html(book.replace("_20", "_21")))), /changed during/);
  assert.equal(await loadIrishHouseholds(root, at), null);
});
