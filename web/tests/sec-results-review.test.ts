import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { publishSnapshot, verifyPublicationTree } from "../lib/consensus/history.ts";
import { attachReview, type ReviewPacket } from "../lib/consensus/reviewed.ts";
import { attachReviewedReleases, validateReleaseCitation } from "../lib/reviewed-releases-editorial.ts";
import { publishEditorialBrief, validateEditorialPublication } from "../scripts/publish-editorial-brief.ts";
import { savedPublicData } from "../lib/saved-public-data.ts";
import { seedReleaseBook } from "./publisher-fixture.ts";

import { checkReviewSources, loadReviewedOriginal, prepareReviewSources } from "../lib/consensus/review-sources.ts";
import {
  collectCompanyReleases, completedResultsDays, indexForReview, replayResultsSource,
  resultsCandidates, resultsDocument, resultsExhibit, resultsIndexURL, resultsSource
} from "../lib/consensus/sec-results-review.ts";

const cutoff = "2026-12-11T10:00:00.000Z";
const next = "2026-12-12T10:00:00.000Z";
const receipt = ".editorial/release-review/results";
const filing = { date: "2026-12-10", cik: "909832", accession: "0000909832-26-000181" };
const indexURL = resultsIndexURL(filing);
const path = "/Archives/edgar/data/909832/000090983226000181/sales.htm";
const url = "https://www.sec.gov" + path;
const heading = "Form 8-K - Current report SEC Accession No. 0000909832-26-000181 Filing Date 2026-12-10 " +
  "Accepted 2026-12-10 16:20:01 Documents 24 Period of Report 2026-12-10 Items " +
  "Item 2.02: Results of Operations and Financial Condition Item 9.01: Financial Statements and Exhibits " +
  "(Filer) CIK : 0000909832 ";
const link = '<tr><td><a href="' + path + '">sales.htm</a></td><td>EX-99.1</td></tr>';
const html = heading + link;
const body = "<title>EX-99.1</title> December 10, 2026 quarterly results. Synthetic example.";
const make = (s: string, retrievedAt = cutoff) => ({
  bytes: Buffer.from(s), sha256: createHash("sha256").update(s).digest("hex"), retrievedAt,
});
const row = (date = filing.date, formType = "8-K", id = filing.accession) => ({
  dateFiled: date.replaceAll("-", ""), formType, cik: filing.cik,
  fileName: "edgar/data/" + filing.cik + "/" + id + ".txt",
});
const encode = (rows: unknown[]) => Buffer.from(JSON.stringify(rows));
const source = resultsSource(filing, make(html), make(body));
async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(cutoff) });
  const root = await mkdtemp(join(tmpdir(), "tdc-sec-results-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "lib/consensus"), { recursive: true });
  await writeFile(join(root, "lib/consensus/reviewed-developments.json"), JSON.stringify({ sources: [source] }));
  await indexForReview(root, filing.date, cutoff, async () => make(JSON.stringify([row()])));
  return root;
}
async function save(root: string) {
  await resultsDocument(root, filing, "index", indexURL, async () => make(html));
  await resultsDocument(root, filing, "release", url, async () => make(body));
}

test("only completed EDGAR dates in the trailing week count, even across a weekend or exchange holiday", () => {
  assert.deepEqual(completedResultsDays("2026-12-14T06:00:00.000Z"),
    ["2026-12-11", "2026-12-10", "2026-12-09", "2026-12-08", "2026-12-07"]);
  assert.equal(completedResultsDays("2026-12-15T02:59:59.999Z")[0], "2026-12-11");
  assert.equal(completedResultsDays("2026-12-15T03:00:00.000Z")[0], "2026-12-14");
  assert.equal(completedResultsDays("2026-12-26T06:00:00.000Z")[0], "2026-12-24");
  assert.equal(completedResultsDays("2027-01-02T06:00:00.000Z")[0], "2026-12-31");
  assert.equal(completedResultsDays("2027-03-27T03:00:00.000Z")[0], "2027-03-26");
  assert.throws(() => completedResultsDays(""));
});

test("daily result candidates reject mismatched dates, malformed paths and duplicated accessions", () => {
  const rows = (...values: unknown[]) => resultsCandidates(encode(values), filing.date);
  assert.deepEqual(rows(row()), [filing]);
  assert.deepEqual(rows(row(filing.date, "8-K/A")), [{ ...filing, amendment: true }]);
  assert.deepEqual(rows(row(filing.date, "10-Q")), []);
  assert.throws(() => rows(row(), row()));
  assert.throws(() => rows(row("2026-12-09")));
  assert.throws(() => rows(row(), row("2026-12-11")));
  assert.throws(() => rows({ ...row(), cik: "789019" }));
  assert.throws(() => rows({ ...row(), fileName: row().fileName.replace(".txt", ".pdf") }));
  assert.throws(() => resultsIndexURL({ ...filing, accession: "bad" }));
});

test("match EDGAR time, form, CIK, item, single exhibit and dateline before reporting", () => {
  assert.equal(source.publishedAt, "2026-12-10T21:20:01.000Z");
  assert.equal(source.url, url);
  assert.equal(source.retrievedAt, cutoff);
  assert.equal(resultsExhibit(filing, make(html.replace("Item 2.02", "Item 5.02"))), null);
  assert.throws(() => resultsExhibit({ ...filing, amendment: true }, make(html)));
  assert.throws(() => resultsExhibit(filing, make(html, "2026-12-10T21:20:00.000Z")));
  for (const s of [html + link, html.replace("8-K", "8-K/A"), html.replace("-000181", "-000180"),
  html.replace("CIK : 0000909832", "CIK : 0000789019"), html.replace("Item 9.01", "Item 8.01"),
  html.replace("Filing Date 2026-12-10", "Filing Date 2026-12-09"), html.replace("16:20:01", "25:71:04"),
  html.replace(path, path.replace("909832", "789019")), html.replace(path, "https://example.com/sales.htm"),
  html.replace("EX-99.1", "EX-99.2")]) assert.throws(() => resultsExhibit(filing, make(s)));
  for (const s of [body.replace("10,", "11,"), body.replace("quarterly", "preliminary"),
  body.replace("EX-99.1", "EX-99.2"), "<script>" + body + "</script>"])
    assert.throws(() => resultsSource(filing, make(html), make(s)));
  assert.throws(() => resultsSource(filing, make(html), { ...make(body), sha256: "a".repeat(64) }));
});

test("offline replay verifies private originals and does not preserve an upstream error as the original", async t => {
  const root = await setup(t);
  await assert.rejects(resultsDocument(root, filing, "index", indexURL, async () => make("<html>Denied</html>")));
  await assert.rejects(resultsDocument(root, filing, "release", url, async () => make("Sign in")));
  await assert.rejects(resultsDocument(root, filing, "release", url.replace("909832", "789019"), async () => make(body)));
  await save(root);
  assert.equal(await checkReviewSources(root, [source]), 1);
  assert.deepEqual((await loadReviewedOriginal(root, source)).bytes, make(body).bytes);
  for (const changed of [{ ...source, name: "Wrong ticker" }, { ...source, url: url + "?query=1" },
  { ...source, publishedAt: cutoff }, { ...source, id: source.id.replace("909832", "789019") }])
    await assert.rejects(replayResultsSource(root, changed));
  await assert.rejects(replayResultsSource(root, source, "2026-12-11T09:59:59.000Z"));
  const file = join(root, receipt, filing.accession + "-release.json");
  assert.equal((await stat(file)).mode & 0o077, 0);
  await chmod(file, 0o644);
  await assert.rejects(checkReviewSources(root, [source]));
  await chmod(file, 0o600);
  const doc = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...doc, sha256: "f".repeat(64) }));
  await assert.rejects(checkReviewSources(root, [source]));
});

test("missing later days and amendments stop reuse, leaving the original review reproducible", async t => {
  const root = await setup(t);
  await save(root);
  t.mock.timers.setTime(Date.parse(next));
  await assert.rejects(checkReviewSources(root, [source]), /Missing SEC results index/);
  for (const date of completedResultsDays(next)) {
    if (date === filing.date) continue;
    const r = date > filing.date ? row(date, "8-K/A", "0000909832-26-000182") : row(date, "4");
    await indexForReview(root, date, next, async () => make(JSON.stringify([r]), next));
  }
  await assert.rejects(checkReviewSources(root, [source]), /Later issuer amendment/);
  assert.deepEqual((await replayResultsSource(root, source, cutoff)).source, source);
  const offline = async () => { throw Error("Unexpected network"); };
  const queue = await collectCompanyReleases(root, next, [source], offline);
  assert.deepEqual(queue.releases, []);
  assert.equal(queue.companies.requested, 0);
  assert.equal(queue.companies.amendments.length, 1);
  assert.deepEqual(queue.issues.map(x => x.reason), ["reviewed_issuer_amended"]);
  assert.deepEqual((await collectCompanyReleases(root, next, [], offline)).issues, []);
});

test("daily preparation includes verified companies even when both government calendars fail", async t => {
  const root = await setup(t);
  await save(root);
  for (const date of completedResultsDays(cutoff)) {
    if (date === filing.date) continue;
    await indexForReview(root, date, cutoff, async () => make(JSON.stringify([row(date, "4")])));
  }
  const queue = await prepareReviewSources(root, async () => { throw Error("Down"); });
  assert.equal(queue.companies?.requested, 0);
  assert.equal(queue.companies?.filings, 1);
  assert.equal(queue.issues.length, 2);
  assert.deepEqual(queue.releases.map(x => [x.source, x.status]), [[source, "reviewed"]]);
  assert.equal(JSON.stringify(queue).includes(body), false);
  const changed = await collectCompanyReleases(root, cutoff, [{ ...source, sha256: "b".repeat(64) }]);
  assert.equal(changed.releases[0].status, "source_changed");
});

test("editorial results cite the exact exhibit, leaving filing counts unchanged and failing on a later amendment", async t=>{
  const root = await setup(t);
  await save(root);
  const packet: ReviewPacket = {
    schemaVersion:1, reviewedAt:cutoff, reviewer:"Synthetic test", sources:[source], earnings:[],
    developments:[{id:"sample-results",title:"Test issuer results",facts:"Synthetic test only.",sourceIds:[source.id],
      limitation:"Test only.",impacts:[{instrument:"SPY",channel:"Revenue growth",interpretation:"Synthetic test only."}]}],
  };
  await writeFile(join(root,"lib/consensus/reviewed-developments.json"),JSON.stringify(packet));
  await writeFile(join(root,".editorial/release-review/latest.json"),
    JSON.stringify({asOf:cutoff,releases:[{source,status:"reviewed"}]}));
  const base={scope:"market" as const,schemaVersion:1 as const,collectedAt:cutoff,sources:[],limitations:["Test only."]};
  const evidence=await attachReviewedReleases(root,base,[source.id]);
  const s=evidence.sources[0];
  const {id,title}=s;
  assert.equal(s.kind,"sec_results");
  assert.deepEqual(s.observationDates,[filing.date]);
  assert.deepEqual(savedPublicData(base),savedPublicData(evidence));
  assert.throws(()=>validateReleaseCitation({...s,kind:"sec"}));
  assert.throws(()=>validateReleaseCitation({...s,id:"OTHER"}));
  assert.throws(()=>validateReleaseCitation({...s,url:indexURL,retrievalUrl:indexURL}));
  assert.throws(()=>validateReleaseCitation({...s,observationDates:["2026-12-09"]}));
  const brief={status:"ok",scope:"market",createdAt:cutoff,message:"Research test.",sources:[{id,title,url}],
    data:{headline:"Test results",summary:"Original exhibit.",limitations:["Test only."],
      bull:[],bear:[],watch:[{text:"Synthetic observation.",sourceIds:[id]}]}};
  assert.throws(()=>validateEditorialPublication({...brief,sources:[{id,title:"Edited",url}]},evidence),/verified release/);
  const b=join(root,"brief.json"),e=join(root,"evidence.json");
  await writeFile(b,JSON.stringify(brief));
  await writeFile(e,JSON.stringify(evidence));
  assert.equal((await publishEditorialBrief(b,e,{root,checkOnly:true})).published,false);
  t.mock.timers.setTime(Date.parse(next));
  const amended=row("2026-12-11","8-K/A","0000909832-26-000182");
  await indexForReview(root,"2026-12-11",next,async()=>make(JSON.stringify([amended]),next));
  await assert.rejects(publishEditorialBrief(b,e,{root}),/Later issuer amendment/);
  await assert.rejects(readFile(join(root,"lib/published-brief.json")),{code:"ENOENT"});
});

test("a later issuer correction blocks carrying the same story under lock without altering the first edition", async t => {
  const root = await setup(t);
  await save(root);
  await seedReleaseBook(root);
  const packet: ReviewPacket = {
    schemaVersion: 1, reviewedAt: cutoff, reviewer: "Synthetic acceptance test", sources: [source], earnings: [],
    developments: [{ id: "sample-company-release", title: "Sample issuer results", facts: "Synthetic fixture only.",
      sourceIds: [source.id], limitation: "This fixture has no voting rights.",
      impacts: [{ instrument: "SPY", channel: "Sales results", interpretation: "A synthetic observation only." }] }],
  };
  const edition = (time: string) => attachReview({
    schemaVersion: 1, origin: "prospective", engineVersion: "consensus-rules-1.1.0",
    id: time.replaceAll(/[:.]/g, "-"), issuedAt: time, cutoff: time, signals: [], catalysts: [],
    sourcesAttempted: 1, collectionErrors: [],
  }, packet);
  const first = edition(cutoff), second = edition(next);
  assert.equal((await publishSnapshot(root, first)).changed, true);
  const file = (id: string) => join(root, "public/consensus", id + ".json");
  const before = await readFile(file(first.id));
  t.mock.timers.setTime(Date.parse(next));
  const amended = row("2026-12-11", "8-K/A", "0000909832-26-000182");
  await indexForReview(root, "2026-12-11", next, async () => make(JSON.stringify([amended]), next));
  await assert.rejects(publishSnapshot(root, second), /Later issuer amendment/);
  await assert.rejects(readFile(file(second.id)), { code: "ENOENT" });
  assert.deepEqual(await readFile(file(first.id)), before);
  await verifyPublicationTree(root);
});
