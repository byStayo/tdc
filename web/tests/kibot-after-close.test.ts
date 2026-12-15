import { saveClosingCheck, readClosingCheck } from "../lib/consensus/closing-checks.ts";
import { seedReleaseBook } from "./publisher-fixture.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { ctaReferenceUrl } from "../lib/consensus/cta-reference.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { ETF_CASH_SOURCES } from "../lib/consensus/corporate-adjustment.ts";
import { exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { digest, publishSnapshot } from "../lib/consensus/history.ts";
import { completedRegularSession, evaluatePrivateAfterClose, reviewedFund, type CloseProof, type SessionFundProof } from "../lib/consensus/kibot-after-close.ts";
import { KIBOT_PRICE_CITATION } from "../lib/consensus/kibot.ts";
import { summarizePrivateSessions, verifiedPrivateSession, verifyPreviousResearchSessions } from "../lib/consensus/kibot-verified-session.ts";
import { historicalHourReview, needsPrivateHours, nasdaqDaily, retainedSessionWitnesses, STOCKLAKE_HISTORY } from "../lib/consensus/kibot-session-witnesses.ts";
import { recordPreopenReceipt } from "../lib/consensus/preopen-receipt.ts";
import { missingSignals } from "../lib/consensus/registry.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const hash = (v: Buffer | string) => createHash("sha256").update(v).digest("hex");
const clock = (day: string) => exchangeSession(day)!;
const first = "2026-11-16", target = "2026-11-17";
function edition(day: string): Snapshot {
  const at = day + "T13:00:00.000Z";
  const signal = missingSignals(at)[0];
  return { id: at.replace(/[:.]/g, "-"), issuedAt: at, cutoff: at, schemaVersion: 1, origin: "prospective",
    engineVersion: "consensus-rules-1.1.0", signals: [{ ...signal, status: "available",
      series: [{ date: "2026-11-12", value: +day.slice(-2) }], scores: { daily: .2, weekly: .1, monthly: -.1 },
      source: { ...signal.source, observedAt: "2026-11-12", sha256: "1".repeat(64) } }],
    catalysts: [], sourcesAttempted: 1, collectionErrors: [] };
}
function fund(day: string, previous: string, exDate = false): SessionFundProof {
  const capturedAt = day + "T22:00:00.000Z", stamp = { capturedAt, sha256: "a".repeat(64) };
  const bars = [previous, day].map(d => ({ ...clock(d), open: 100, close: 101 }));
  return { symbol: "QQQ", asTraded: bars, selectedBars: structuredClone(bars), sources: {
    kibot: { ...stamp, source: KIBOT_PRICE_CITATION, basis: "as-traded regular-session first and last trade" },
    secondary: { ...stamp, source: STOCKLAKE_HISTORY, basis: "provider daily OHLCV; venue, eligible trade and adjustment method unspecified" },
    issuer: { ...stamp, source: ETF_CASH_SOURCES.QQQ, targetExDates: exDate ? [{ session: day, amount: .03 }] : [] },
  } };
}
const now = "2026-11-18T03:00:00.000Z";

test("requires the completed full regular session, independent direction, prices, issuer, and real source clocks", () => {
  assert.throws(() => completedRegularSession("2026-11-27", "2026-11-28T22:00:00.000Z"), /full exchange/);
  assert.throws(() => completedRegularSession(target, clock(target).closeAt), /completed/);
  assert.throws(() => completedRegularSession("2026-11-15", now), /full exchange/);
  const row = fund(target, first, true);
  function rejects(change: (v: SessionFundProof) => void, reason: RegExp) {
    const copy = structuredClone(row); change(copy);
    assert.throws(() => reviewedFund(copy, "QQQ", target, first, edition(target), now), reason);
  }
  rejects(v => { v.asTraded[1].close = 99.999; v.selectedBars[1].close = 100.001; }, /directions disagree/);
  rejects(v => { v.selectedBars[1].open += .04; }, /prices or directions/);
  rejects(v => { v.selectedBars[1].close += .2; }, /prices or directions/);
  rejects(v => { v.selectedBars[0].close -= .02; }, /cash basis/);
  rejects(v => { v.asTraded[0] = v.asTraded[1]; }, /session clock/);
  rejects(v => { v.asTraded[1].openAt = v.asTraded[0].openAt; }, /session clock/);
  rejects(v => { v.sources.issuer.capturedAt = clock(target).openAt; }, /post-close/);
  rejects(v => { v.sources.kibot.capturedAt = "2026-11-18T05:00:00.000Z"; }, /post-close/);
  rejects(v => { v.sources.issuer.source = ETF_CASH_SOURCES.DIA; }, /official issuer/);
  rejects(v => { v.sources.secondary!.source = KIBOT_PRICE_CITATION; }, /secondary/);
  const result = reviewedFund(row, "QQQ", target, first, edition(target), now);
  assert.equal(result.returnPct, (101 / 100 - 1) * 100);
  assert.equal(result.key, edition(target).id + ":QQQ:daily");
  assert.equal(result.directionCorrect, null);
  assert.ok(!("adjustment" in result) && !("entry" in result));
});

async function prepareCheckout(root:string) {
  await seedReleaseBook(root);
  await symlink(new URL("../scripts", import.meta.url), join(root, "scripts"));
}

async function syntheticSources(root: string, sourceDir: string, day: string, previous: string, exDate: boolean) {
  const issued = edition(day);
  await publishSnapshot(root, issued);
  const archive = await readFile(join(root, "public/consensus", issued.id + ".json"));
  const index = await readFile(join(root, "public/consensus/index.json"));
  const stamp = await recordPreopenReceipt(root, day, issued.id, archive, index, day + "T13:15:00.000Z");
  const row = fund(day, previous, exDate);
  const dir = join(sourceDir, "sources", day);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const capturedAt = row.sources.kibot.capturedAt, usDay = day.slice(5, 7) + "/" + day.slice(-2) + "/" + day.slice(0, 4);
  const csv = usDay + ",100,102,99,101,2500\n";
  row.sources.kibot.sha256 = hash(csv);
  await durableJSON(join(dir, "QQQ-kibot.json"), { source: KIBOT_PRICE_CITATION, symbol: "QQQ", first: day, through: day,
    unadjusted: true, capturedAt, csv, sha256: hash(csv) });
  const history = { symbol: "QQQ", count: 1, history: [{ date: day, open: 100, high: 102, low: 99, close: 101, volume: 2500 }] };
  const body = JSON.stringify({ result: { content: [{ type: "text", text: JSON.stringify(history) }] } });
  row.sources.secondary!.sha256 = hash(body);
  await durableJSON(join(dir, "stocklake-QQQ.json"), { provider: "stocklake", status: 200, capturedAt,
    url: STOCKLAKE_HISTORY, rawText: body, sha256: hash(body) });
  const cash = [{ exDate: "2026-09-21", distributionAmountPerUnit: .75143 }];
  if (exDate) cash.push({ exDate: day, distributionAmountPerUnit: .03 });
  const bytes = Buffer.from(JSON.stringify({ cusip: "46090E103", currencyCode: "USD", distributions: cash }));
  row.sources.issuer.sha256 = hash(bytes);
  await writeFile(join(dir, "issuer-QQQ.bin"), bytes, { mode: 0o600 });
  await durableJSON(join(dir, "issuer-QQQ.json"), { url: ETF_CASH_SOURCES.QQQ, sha256: hash(bytes), capturedAt });
  const proof: CloseProof = { schemaVersion: 1, purpose: "owner-private-after-close-ETF-proof", day, previous, edition: issued.id,
    market: clock(day), pin: { session: day, edition: issued.id, byteSha256: stamp.archiveSha256, publiclyObservedAt: stamp.observedAt,
      source: "pre-open" }, sources: { QQQ: row } };
  return { proof, dir, archive };
}
async function store(sourceDir: string, proof: CloseProof) {
  const path = join(sourceDir, proof.day + "-" + digest(proof) + ".json");
  await durableJSON(path, proof);
  return path;
}

test("the offline entry replays dated bytes, preserves outcome identity on repeat, and requires the previous control on an ex-date", async () => {
  const root = await mkdtemp(join(tmpdir(), "consensus-kibot-close-"));
  try {
    await prepareCheckout(root);
    const sourceDir = join(root, "inputs");
    const start = await syntheticSources(root, sourceDir, first, "2026-11-13", false);
    const finish = await syntheticSources(root, sourceDir, target, first, true);
    const file = await store(sourceDir, finish.proof);
    await rename(start.dir, start.dir + "-pending");
    assert.equal((await evaluatePrivateAfterClose(root, target, file)).qualified, 0);
    await rename(start.dir + "-pending", start.dir);
    const report = await evaluatePrivateAfterClose(root, target, file);
    assert.deepEqual([report.qualified, report.added, report.called, report.pending.length, report.allInputsCapturedOnSessionDate], [1, 1, 0, 4, 1]);
    assert.ok(!JSON.stringify(report).includes("returnPct"));
    const resultFile = join(root, ".consensus/private-kibot/after-close", target, "QQQ.json");
    assert.equal((await evaluatePrivateAfterClose(root, first, await store(sourceDir, start.proof))).qualified, 1);
    const bytes = await readFile(resultFile);
    assert.equal((await stat(resultFile)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(bytes.toString()).returnPct, (101 / 100 - 1) * 100);
    assert.equal((await evaluatePrivateAfterClose(root, target, file)).added, 0);
    assert.deepEqual(await readFile(resultFile), bytes);
    await assert.rejects(access(join(root, ".consensus/private-kibot/evaluation.json")));
    assert.deepEqual(await readFile(join(root, "public/consensus", finish.proof.edition + ".json")), finish.archive);
    const missing = structuredClone(finish.proof);
    missing.pin = null;
    const replay = await evaluatePrivateAfterClose(root, target, await store(sourceDir, missing));
    assert.equal(replay.qualified, 1);
    missing.pin = { ...finish.proof.pin!, source: "independently-observed-index" };
    assert.equal((await evaluatePrivateAfterClose(root, target, await store(sourceDir, missing))).qualified, 1);
    missing.preopen = { edition: finish.proof.edition, observedAt: target + "T13:20:00.000Z", archiveSha256: finish.proof.pin!.byteSha256 };
    assert.equal((await evaluatePrivateAfterClose(root, target, await store(sourceDir, missing))).qualified, 1);
    missing.preopen.archiveSha256 = "e".repeat(64);
    await assert.rejects(evaluatePrivateAfterClose(root, target, await store(sourceDir, missing)), /pre-open/);
    delete missing.preopen;
    missing.pin.publiclyObservedAt = clock(target).openAt;
    await assert.rejects(evaluatePrivateAfterClose(root, target, await store(sourceDir, missing)), /pre-open/);
    const forged = structuredClone(finish.proof);
    forged.sources.QQQ!.asTraded[1].close = 100.99;
    assert.equal((await evaluatePrivateAfterClose(root, target, await store(sourceDir, forged))).qualified, 0);
    const changed = structuredClone(finish.proof);
    changed.sources.QQQ!.sources.issuer.targetExDates = [];
    assert.equal((await evaluatePrivateAfterClose(root, target, await store(sourceDir, changed))).qualified, 0);
    const issuer = join(finish.dir, "issuer-QQQ.bin");
    await writeFile(issuer, "{}");
    assert.equal((await evaluatePrivateAfterClose(root, target, file)).qualified, 0);
    assert.deepEqual(await readFile(resultFile), bytes);
    await durableJSON(file, start.proof);
    await assert.rejects(evaluatePrivateAfterClose(root, target, file), /digest/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("the live receipt format replays the final CTA participant file and Nasdaq Open and Close/Last", async () => {
  const root = await mkdtemp(join(tmpdir(), "consensus-kibot-witness-"));
  try {
    await prepareCheckout(root);
    const sourceDir = join(root, "inputs");
    const { proof, dir } = await syntheticSources(root, sourceDir, target, first, false);
    const qqq = proof.sources.QQQ!;
    const at = qqq.sources.kibot.capturedAt;
    const table = { headers: { date: "Date", open: "Open", close: "Close/Last", high: "High", low: "Low" },
      rows: [{ date: "11/17/2026", open: "$100", close: "$101", low: "$99", high: "$102" }] };
    const url = nasdaqDaily("QQQ", target, target); // A saved proof may use the earlier single-date request.
    async function nasdaq() {
      const bytes = Buffer.from(JSON.stringify({ status: { rCode: 200 }, data: { symbol: "QQQ", tradesTable: table } }));
      qqq.sources.historical = { source: url, basis: "Nasdaq historical Open and Close/Last", capturedAt: at, sha256: hash(bytes) };
      await durableJSON(join(dir, "QQQ-daily.json"), { url, symbol: "QQQ", kind: "daily", status: 200,
        requestedAt: target + "T21:15:00.000Z", capturedAt: at, sha256: hash(bytes), body: bytes.toString("base64") });
    }
    await nasdaq();
    const spy = structuredClone(qqq); spy.symbol = "SPY";
    delete spy.sources.secondary; delete spy.sources.historical;
    const stamp = "2026-11-18T01:00:20.120Z", capturedAt = "2026-11-18T01:05:00.000Z";
    const header = "Msg Cat/Type,TransTime,SeqNum,Symbol,instrumentType,partiId,prevClosePriceDate,lastClosePrice,highPrice,lowPrice,openPrice,totalVolume,shortSaleRestrictionInd,primaryListingMarketPartiId,financialStausInd,numberOfParticipants";
    const lines = ["Tue Nov 17 22:03:29 EDT 2026 prod", header];
    for (const s of ["SPY", "DIA", "IWM"]) lines.push(
      `FractionalConsolidatedEODSummary,_16:15:00.00,_21,${s},Equity,AMEX,_,100,102,99,,5000, ,ARCA,0,16,`,
      `FractionalConsolidatedEODSummary,_20:00:20.12,_23,${s},Equity,AMEX,_,101,102,99,,5000, ,ARCA,0,16,`,
      `FractionalParticipantEODSummary,_20:00:20.12,_24,${s},Equity,ARCA,_,101,102,99,100,3000,,,,,+`,
    );
    const raw = Buffer.from(lines.join("\r\n") + "\r\n");
    spy.sources.listing = { source: ctaReferenceUrl(target), capturedAt, sha256: hash(raw),
      basis: "as-traded-primary-listing-participant-eod-summary", summaryAt: stamp };
    await durableJSON(join(dir, "cta.json"), { source: ctaReferenceUrl(target), capturedAt, sha256: hash(raw) });
    await writeFile(join(dir, "cta-" + hash(raw) + ".csv.gz"), gzipSync(raw), { mode: 0o600 });
    const native = JSON.parse(await readFile(join(dir, "QQQ-kibot.json"), "utf8"));
    await durableJSON(join(dir, "SPY-kibot.json"), { ...native, symbol: "SPY" });
    const issuer = Buffer.from(JSON.stringify([{ exDate: "09/18/2026", dividend: "1.888834", shortTeamCapital: "-", longTeamCapital: "-" }]));
    spy.sources.issuer = { source: ETF_CASH_SOURCES.SPY, capturedAt: at, sha256: hash(issuer), targetExDates: [] };
    await durableJSON(join(dir, "issuer-SPY.json"), { url: ETF_CASH_SOURCES.SPY, capturedAt: at, sha256: hash(issuer) });
    await writeFile(join(dir, "issuer-SPY.bin"), issuer, { mode: 0o600 });
    proof.sources.SPY = spy;
    const report = await evaluatePrivateAfterClose(root, target, await store(sourceDir, proof));
    assert.equal(report.qualified, 2, JSON.stringify(report.pending));
    table.headers.close = "NOCP";
    await nasdaq();
    const partial = await evaluatePrivateAfterClose(root, target, await store(sourceDir, proof));
    assert.equal(partial.qualified, 1); assert.ok(partial.pending.some(m => m.instrument === "QQQ"));
    spy.sources.listing.summaryAt = "2026-11-18T01:00:22.120Z";
    assert.equal((await evaluatePrivateAfterClose(root, target, await store(sourceDir, proof))).qualified, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a dated raw-source directory settles with the canonical pre-open receipt and no previous-day or parallel bundle", async () => {
  const root = await mkdtemp(join(tmpdir(), "consensus-kibot-sourcedir-"));
  try {
    await prepareCheckout(root);
    const sourceRoot = join(root, "original-captures"), ownerDir = join(sourceRoot, "sources");
    const { proof } = await syntheticSources(root, sourceRoot, target, first, false);
    const result = await evaluatePrivateAfterClose(root, target, { sources: ownerDir });
    assert.deepEqual([result.qualified, result.added, result.called], [1, 1, 0]);
    const dir = join(root, ".consensus/private-kibot/after-close", target);
    const row = JSON.parse(await readFile(join(dir, "QQQ.json"), "utf8"));
    const artifact = JSON.parse(await readFile(join(dir, target + "-" + row.proofDigest + ".json"), "utf8"));
    assert.equal(artifact.sources.QQQ.asTraded.length, 1);
    assert.equal(artifact.sources.QQQ.asTraded[0].session, target);
    assert.deepEqual(artifact.sources.QQQ.sources.issuer, proof.sources.QQQ!.sources.issuer);
    assert.ok(!artifact.pin);
    assert.equal(result.preopenObservedAt, proof.pin?.publiclyObservedAt);
    assert.equal((await evaluatePrivateAfterClose(root, target, { sources: ownerDir })).added, 0);
    const savedEdition = edition(target), at = new Date().toISOString();
    const report = await verifiedPrivateSession(root, [savedEdition], target, savedEdition.engineVersion, at);
    const settled = report.funds.filter(fund => fund.status === "resolved");
    assert.deepEqual(settled.map(fund => [fund.instrument, fund.actualDirection, fund.returnPct]), [["QQQ", "up", row.returnPct]]);
    const archive = await readFile(join(root, "public/consensus", savedEdition.id + ".json"));
    const check = (bytes = archive, asOf = new Date().toISOString(), observed = result.preopenObservedAt) =>
      readClosingCheck(root, target, savedEdition.id, observed, bytes, asOf);
    assert.equal(await check(), undefined);
    const stamp = await saveClosingCheck(root, target, savedEdition.id);
    assert.deepEqual(stamp.verified, ["QQQ"]);
    assert.deepEqual(stamp.eligible, settled[0].inputEligible ? ["QQQ"] : []);
    assert.deepEqual(await check(), stamp);
    assert.equal(await check(Buffer.from("wrong issue")), "review");
    assert.equal(await check(archive, result.preopenObservedAt), "review");
    assert.equal(await check(archive, stamp.checkedAt, stamp.checkedAt), "review");
    const receiptFile = join(root, ".consensus/private-research/closing-checks", target + ".json");
    const receipt = await readFile(receiptFile, "utf8");
    assert.equal((await stat(receiptFile)).mode & 0o777, 0o600);
    assert.doesNotMatch(receipt, /returnPct|asIssuedCall|actualDirection|probability|proofDigest|source|openAt/);
    await writeFile(receiptFile, receipt.replace(/QQQ/g, "TLT"));
    assert.equal(await check(), "review");
    await writeFile(receiptFile, receipt);
    assert.deepEqual(await check(), stamp);
    const counted = summarizePrivateSessions([report, structuredClone(report)], first);
    assert.equal(counted.through, target); assert.equal(counted.selected, 1);
    assert.deepEqual(counted.selections, [{ session: target, edition: savedEdition.id, instrument: "QQQ", inputEligible: settled[0].inputEligible }]);
    assert.equal(counted.daily.find(fund => fund.instrument === "QQQ")?.sessions, 1);
    const qqq = report.funds.find(fund => fund.instrument === "QQQ")!;
    const conflicting = { ...report, funds: [{ ...qqq, actualDirection: "down" }] };
    assert.throws(() => summarizePrivateSessions([report, conflicting], first), /disagree/);
    const template = JSON.parse(await readFile(new URL("../public/consensus/kibot-research.json", import.meta.url), "utf8"));
    const previous = { ...template, through: target, daily: counted.daily };
    const identity = { aggregateSha256: digest(previous), identitiesSha256: digest(counted.identities), identities: counted.identities };
    verifyPreviousResearchSessions(previous, identity, [report], counted);
    for (const [replacement, requiredReceipt, reason] of [
      ["2026-11-18", null, /previously published/], [first, identity, /previously counted/],
    ] as const) {
      const different = [{ ...report, session: replacement }];
      assert.throws(() => verifyPreviousResearchSessions(previous, requiredReceipt, different, summarizePrivateSessions(different, target)), reason);
    }
    const filename = join(dir, "QQQ.json");
    await durableJSON(filename, { ...row, returnPct: -3 });
    assert.equal(await check(), "review");
    await assert.rejects(saveClosingCheck(root, target, savedEdition.id), /reviewed prices/);
    await assert.rejects(verifiedPrivateSession(root, [savedEdition], target, savedEdition.engineVersion, at), /reviewed prices/);
    await durableJSON(filename, { ...row, retrospective: true });
    const historical = await verifiedPrivateSession(root, [savedEdition], target, savedEdition.engineVersion, at);
    assert.equal(summarizePrivateSessions([historical], first).selected, 0);
    await durableJSON(filename, row);
    await rename(join(root, ".consensus/private-preopen", target), join(root, ".consensus/private-preopen", "unavailable"));
    await assert.rejects(verifiedPrivateSession(root, [savedEdition], target, savedEdition.engineVersion, at), /No pre-open/);
    await assert.rejects(evaluatePrivateAfterClose(root, target, { sources: ownerDir }), /No pre-open/);
    await assert.rejects(evaluatePrivateAfterClose(root, target, await store(sourceRoot, proof)), /No pre-open/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("an ex-date return records the actual arrival time of the independent prior-close evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "consensus-kibot-exdate-clock-"));
  try {
    await prepareCheckout(root);
    const sourceRoot = join(root, "captures");
    const before = await syntheticSources(root, sourceRoot, first, "2026-11-13", false);
    await syntheticSources(root, sourceRoot, target, first, true);
    const file = join(before.dir, "QQQ-kibot.json"), original = JSON.parse(await readFile(file, "utf8"));
    const late = "2026-11-18T05:17:20.000Z";
    await durableJSON(file, { ...original, capturedAt: late });
    const state = await evaluatePrivateAfterClose(root, target, { sources: join(sourceRoot, "sources") });
    assert.equal(state.qualified, 1); assert.equal(state.allInputsCapturedOnSessionDate, 0);
    const record = JSON.parse(await readFile(join(root, ".consensus/private-kibot/after-close", target, "QQQ.json"), "utf8"));
    assert.equal(record.observedAt, late);
    assert.equal(record.cashBoundary.native.capturedAt, late);
    assert.equal(record.cashBoundary.native.sha256, original.sha256);
    const at = new Date().toISOString(), issued = edition(target);
    const read = () => verifiedPrivateSession(root, [issued], target, issued.engineVersion, at);
    assert.equal((await read()).funds.filter(fund => fund.status === "resolved").length, 1);
    const outcomeDir = join(root, ".consensus/private-kibot/after-close", target), filename = join(outcomeDir, "QQQ.json");
    const altered = structuredClone(record);
    altered.cashBoundary.native.sha256 = "b".repeat(64);
    await durableJSON(filename, altered);
    await assert.rejects(read(), /reviewed prices/);
    // Older external proofs did not always contain prior-session hashes. Recover them independently from the original files.
    const legacy = JSON.parse(await readFile(join(outcomeDir, target + "-" + record.proofDigest + ".json"), "utf8"));
    delete legacy.sources.QQQ.cashBoundary;
    await durableJSON(join(outcomeDir, target + "-" + digest(legacy) + ".json"), legacy, true);
    await durableJSON(filename, { ...record, proofDigest: digest(legacy) });
    await symlink(join(sourceRoot, "sources"), join(root, ".consensus/private-kibot/sources"));
    assert.equal((await read()).funds.filter(fund => fund.status === "resolved").length, 1);
    await durableJSON(filename, { ...altered, proofDigest: digest(legacy) });
    await assert.rejects(read(), /reviewed prices/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

async function retainedQqqFixture(dir: string, rows: { date: string; open: string; close: string; high: string; low: string }[], field = "Close/Last") {
  const text = JSON.stringify({ status: { rCode: 200 }, data: { symbol: "QQQ", tradesTable: {
    headers: { date: "Date", open: "Open", close: field, low: "Low", high: "High" }, rows } } });
  const at = target + "T22:00:00.000Z";
  await durableJSON(join(dir, "QQQ-daily.json"), { url: nasdaqDaily("QQQ", target), symbol: "QQQ", kind: "daily", status: 200,
    requestedAt: at, capturedAt: at, body: Buffer.from(text).toString("base64"), sha256: hash(text) });
}
const witnessBar = { date: "11/17/2026", open: "$100", close: "$101", low: "$99", high: "$102" };

test("private after-close retains independently timed native responses while missing website permission keeps the comparison pending", async t => {
  const root = await mkdtemp(join(tmpdir(), "consensus-kibot-capture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await prepareCheckout(root);
  const sourceRoot = join(root, "captures");
  const { dir } = await syntheticSources(root, sourceRoot, target, first, false);
  await rename(join(dir, "stocklake-QQQ.json"), join(root, "retired-test-stocklake.json"));
  await rename(join(dir, "QQQ-kibot.json"), join(root, "retired-test-native.json"));
  let native = 0;
  const read = retainedSessionWitnesses(root, join(sourceRoot, "sources"), target, true, async input => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://api.kibot.com");
    assert.equal(url.searchParams.get("symbol"), "QQQ");
    assert.equal(url.searchParams.get("unadjusted"), "1");
    assert.equal(url.searchParams.get("startdate"), "11/17/2026");
    assert.equal(url.searchParams.get("enddate"), "11/17/2026");
    native++;
    return new Response(native === 1 ? "No data found for the specified period" : "11/17/2026,100,102,99,101,2500\n");
  });
  await assert.rejects(read("QQQ"), /no completed sessions/);
  await assert.rejects(access(join(dir, "QQQ-kibot.json")));
  await assert.rejects(read("QQQ"), /written permission/);
  await access(join(dir, "QQQ-kibot.json"));
  await assert.rejects(access(join(dir, "QQQ-daily.json")));
  await retainedQqqFixture(dir, [witnessBar]);
  const complete = await read("QQQ");
  assert.deepEqual(complete.asTraded, complete.selectedBars);
  assert.deepEqual(await read("QQQ"), complete);
  assert.equal(native, 2);
});

test("a private secondary cannot mask a changed retained exchange price or trigger new website capture", async t => {
  const root = await mkdtemp(join(tmpdir(), "consensus-kibot-late-control-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await prepareCheckout(root);
  const sourceRoot = join(root, "captures");
  const { dir } = await syntheticSources(root, sourceRoot, target, first, false);
  const path = join(dir, "stocklake-QQQ.json"), early = JSON.parse(await readFile(path, "utf8"));
  const packet = JSON.parse(early.rawText), history = JSON.parse(packet.result.content[0].text);
  history.history[0].close = 99;
  packet.result.content[0].text = JSON.stringify(history);
  early.rawText = JSON.stringify(packet); early.sha256 = hash(early.rawText);
  await durableJSON(path, early);
  const before = await readFile(path);
  const read = retainedSessionWitnesses(root, join(sourceRoot, "sources"), target, true, async () => { throw Error("Unexpected request"); });
  const interim = await read("QQQ");
  assert.ok(interim.sources.secondary); assert.equal(interim.selectedBars[0].close, 99);
  assert.throws(() => reviewedFund(interim, "QQQ", target, first, edition(target), new Date().toISOString()), /prices or directions disagree/);
  await retainedQqqFixture(dir, [witnessBar], "Unknown");
  await assert.rejects(read("QQQ"), /price definition differs/);
  await retainedQqqFixture(dir, [witnessBar, witnessBar]);
  await assert.rejects(read("QQQ"), /Duplicate or out-of-range/);
  await retainedQqqFixture(dir, [witnessBar]);
  const final = await read("QQQ");
  assert.ok(final.sources.historical); assert.equal(final.selectedBars[0].close, 101);
  assert.equal(reviewedFund(final, "QQQ", target, first, edition(target), new Date().toISOString()).directionCorrect, null);
  assert.deepEqual(await read("QQQ"), final);
  assert.deepEqual(await readFile(path), before);
});

test("a published Nasdaq historical pair retains its field definition", () => {
  const row = fund(target, first);
  row.sources.historical = { ...row.sources.secondary!, source: nasdaqDaily("QQQ", target), basis: "Nasdaq historical Open and Close/Last" };
  const selected = reviewedFund(row, "QQQ", target, first, edition(target), now);
  assert.equal(selected.sources.independent.basis, "Nasdaq historical Open and Close/Last");
  row.sources.historical.source = nasdaqDaily("TLT", target);
  assert.throws(() => reviewedFund(row, "QQQ", target, first, edition(target), now), /Nasdaq/);
});

const hoursDay = "2026-12-14", hoursPrior = "2026-12-11", verified = "2026-12-15T04:24:00.000Z";
function hoursFeed(overrides: { historicalDay?:string; symbol?: "QQQ" | "TLT"; paid?: boolean; open?: number; priorClose?: number; split?: number; ex?: number; delayed?: boolean } = {}) {
  const symbol = overrides.symbol ?? "QQQ";
  const session = overrides.historicalDay ?? hoursDay;
  const trace: string[] = [];
  const read = async (input: string) => {
    const { pathname, hostname, searchParams: q } = new URL(input);
    trace.push(hostname + pathname);
    if (hostname === "api.kibot.com") {
      assert.equal(q.get("symbol"), symbol);
      const start = q.get("startdate");
      if(overrides.historicalDay)assert.equal(start,"11/23/2026");
      else assert.ok(start === "12/14/2026" || start === "12/11/2026");
      assert.equal(q.get("enddate"), start);
      const o = q.get("splitadjusted") === "1" ? overrides.split ?? 100 : 100;
      return new Response(`${start},${o},102,99,101,2500\n`);
    }
    assert.equal(hostname, "getmarkethistory.com");
    if (pathname === "/api/v1/stocks/us/" + symbol) {
      return Response.json({ dataset: "stocks/us", ticker: symbol, contract: { status: "active", exchange: "NASDAQ" },
        bars: { timeframes: [{ timeframe: "1m", feed: "consolidated", venue: "US consolidated tape",
          last: clock(overrides.delayed ? hoursPrior : hoursDay).closeAt }] } });
    }
    const budget = { "x-bars-remaining": "10000", "x-bars-paid-remaining": overrides.paid ? "100" : "0" };
    if (pathname.endsWith("/fee-rules")) return new Response("fees", { headers: budget });
    const headers = { ...budget, date: new Date().toUTCString(), "content-type": "application/x-ndjson" };
    if (pathname.endsWith("/corporate-actions")) {
      const value = overrides.ex ? JSON.stringify({ cusip: symbol === "TLT" ? "464287432" : "46090E103", id: "7a28d1e3-861d-49e9-8ba8-eabdb5cff97b",
        symbol, type: "cash_dividends", ex_date: hoursDay, process_date: "2026-12-21", payable_date: "2026-12-21",
        record_date: hoursDay, source: null, special: false, foreign: false, old_rate: null, new_rate: null,
        rate: overrides.ex, due_bill_redemption_date: null, extra: null }) + "\n" : "";
      return new Response(value, { headers: { ...headers, "x-row-count": value ? "1" : "0", "x-bars-charged": value ? "1000" : "0" } });
    }
    assert.equal(pathname, "/query/v1/bars/stocks/us/" + symbol + "/1h");
    const opening = q.get("tz") === "Asia/Kolkata";
    const dates = q.get("start") === hoursPrior ? [hoursPrior, session] : [session];
    const rows = dates.map(d => JSON.stringify({
      timestamp: opening ? clock(d).openAt : new Date(Date.parse(clock(d).closeAt) - 3600000).toISOString(),
      symbol, symbol_id: symbol === "TLT" ? 11418 : 9519, open: overrides.open ?? 100, high: 102, low: 99,
      close: d === hoursPrior ? overrides.priorClose ?? 101 : 101,
      volume: 10, vwap: 100, trade_count: 5, is_gap: false, gap_fill_method: 0,
    }));
    return new Response(rows.join("\n") + "\n", { headers: { ...headers, "x-feed": "consolidated",
      "x-session": opening ? "Asia/Kolkata 00:00" : "exchange America/New_York 00:00", "x-row-count": String(rows.length),
      "x-bars-charged": "100", "x-data-through": clock(hoursDay).closeAt } });
  };
  return { read, trace };
}
async function hourlyFixture(t: import("node:test").TestContext, cash = false) {
  const root = await mkdtemp(join(tmpdir(), "tdc-hourly-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await prepareCheckout(root);
  const src = join(root, ".consensus/private-kibot");
  const { dir } = await syntheticSources(root, src, hoursDay, hoursPrior, cash);
  const sources = join(src, "sources");
  await durableJSON(join(root, ".consensus/private-market-history/credentials.json"), { apiKey: "fixture-only" });
  return { root, dir, sources };
}
test("a historical hourly check stays separate from live intake and cannot displace an older comparison",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(verified)});
  const root=await mkdtemp(join(tmpdir(),"tdc-earlier-hours-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await prepareCheckout(root);
  const src=join(root,".consensus/private-kibot"),sources=join(src,"sources");
  const day="2026-11-23",previous="2026-11-20";
  const {dir}=await syntheticSources(root,src,day,previous,false);
  for(const d of [day,"2026-11-24","2026-11-25"]){
    for(const symbol of ["QQQ","TLT"] as const){
      assert(historicalHourReview(symbol,d));
      assert(!needsPrivateHours(symbol,d));
    }
    assert(!historicalHourReview("DIA",d));
  }
  for(const d of [previous,"2026-11-27","2026-12-11",hoursDay])assert(!historicalHourReview("QQQ",d));
  await durableJSON(join(root,".consensus/private-market-history/credentials.json"),{apiKey:"fixture-only"});
  const provider=hoursFeed({historicalDay:day});
  const run=retainedSessionWitnesses(root,sources,day,true,provider.read);
  const alt=join(dir,"stocklake-QQQ.json"),nasdaq=join(dir,"QQQ-daily.json");
  await assert.rejects(run("QQQ"),/Preserve existing/);
  await rename(alt,nasdaq);
  await assert.rejects(run("QQQ"),/Preserve existing/);
  await rm(nasdaq);
  const saved=join(dir,"QQQ-kibot.json");
  await rename(saved,saved+".saved");
  await assert.rejects(run("QQQ"),/Missing native/);
  await rename(saved+".saved",saved);
  assert.equal(provider.trace.length,0);
  const row=await run("QQQ");
  assert(row.sources.hours);
  assert.equal(provider.trace.filter(p=>p.includes("bars/stocks")).length,4);
  assert.equal(provider.trace.filter(p=>p.startsWith("api.kibot.com")).length,1);
  assert(!provider.trace.some(p=>p.includes("nasdaq.com")));
  const replay=retainedSessionWitnesses(root,sources,day,false,async()=>{throw Error("Network on replay");});
  assert.deepEqual(await replay("QQQ",row),row);
  const edited=structuredClone(row);
  edited.sources.hours!.sha256="f".repeat(64);
  await assert.rejects(replay("QQQ",edited),/differs/);
});

test("Nasdaq private checks use the signed hourly grids, raw and split prices, issuer data and no website", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(verified) });
  const { root, dir, sources } = await hourlyFixture(t);
  const provider = hoursFeed();
  const read = retainedSessionWitnesses(root, sources, hoursDay, true, provider.read);
  await assert.rejects(read("QQQ", fund(hoursDay, hoursPrior)), /Missing private hourly/);
  const row = await read("QQQ");
  assert.equal(row.sources.hours?.capturedAt, verified);
  assert.equal(row.sources.secondary, undefined);
  assert.equal(row.sources.historical, undefined);
  assert.equal(provider.trace.filter(p => p.includes("bars/stocks")).length, 4);
  assert.equal(provider.trace.filter(p => p.includes("corporate-actions")).length, 1);
  assert.ok(!provider.trace.some(r => r.includes("nasdaq.com")));
  const requests = provider.trace.length;
  const checked = reviewedFund(row, "QQQ", hoursDay, hoursPrior, edition(hoursDay), verified);
  assert.equal(checked.observedAt, verified);
  assert.equal(checked.returnPct, (101 / 100 - 1) * 100);
  const firstRun = await evaluatePrivateAfterClose(root, hoursDay, { sources });
  assert.deepEqual([firstRun.qualified, firstRun.added, firstRun.pending.length], [1, 1, 4]);
  assert.equal((await evaluatePrivateAfterClose(root, hoursDay, { sources })).added, 0);
  assert.deepEqual(await read("QQQ", row), row);
  const saved = await verifiedPrivateSession(root, [edition(hoursDay)], hoursDay, edition(hoursDay).engineVersion, verified);
  assert.equal(saved.funds.find(f => f.instrument === "QQQ")?.actualDirection, "up");
  const edited = structuredClone(row);
  edited.selectedBars[0].open = 100.01;
  await assert.rejects(read("QQQ", edited), /differs/);
  await rm(join(dir, "QQQ-kibot-split.json"));
  await assert.rejects(read("QQQ"), /split control/);
  await assert.rejects(verifiedPrivateSession(root, [edition(hoursDay)], hoursDay, edition(hoursDay).engineVersion, verified), /split control/);
  assert.equal(provider.trace.length, requests);
});
test("the hourly private comparison enforces the independent distribution and prior closing boundary", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(verified) });
  const { root, sources } = await hourlyFixture(t, true);
  const obs = await retainedSessionWitnesses(root, sources, hoursDay, true, hoursFeed({ ex: .03 }).read)("QQQ");
  assert.equal(obs.asTraded.length, 2);
  assert.equal(obs.cashBoundary?.independent.sha256, obs.sources.hours?.sha256);
  assert.equal((await evaluatePrivateAfterClose(root, hoursDay, { sources })).qualified, 1);
  assert.equal((await evaluatePrivateAfterClose(root, hoursDay, { sources })).added, 0);
});
test("mismatched clocks, price, split, cash and paid balances never fall back to saved Stocklake", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(verified) });
  const cases: [Parameters<typeof hoursFeed>[0], RegExp][] = [
    [{ paid: true }, /free-only/], [{ delayed: true }, /catalogue/], [{ open: 100.04 }, /differs at open/],
    [{ split: 100.01 }, /share bases differ/], [{ ex: .04 }, /corporate actions differ/],
    [{ ex: .03, priorClose: 101.02 }, /ex-date boundary/],
  ];
  for (const [scenario, reason] of cases) {
    const { root, dir, sources } = await hourlyFixture(t, !!scenario?.ex);
    const provider = hoursFeed(scenario);
    await assert.rejects(retainedSessionWitnesses(root, sources, hoursDay, true, provider.read)("QQQ"), reason);
    await assert.rejects(access(join(dir, "QQQ-private-hours.json")));
    assert.ok(!provider.trace.some(r => r.includes("nasdaq.com")));
  }
});

test("TLT hourly review decodes both iShares columns and seals the precise ex-date value", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(verified) });
  const { root, dir, sources } = await hourlyFixture(t);
  const amount = 0.332917;
  const column = (name: string, value: number[]) => ({ name, fullName: "performance.distributions.table." + name, value });
  const bytes = Buffer.from(JSON.stringify({
    exDate: column("exDate", [20261214, 20261102]),
    totalDistribution: column("totalDistribution", [amount, .343177]),
  }));
  const capturedAt = hoursDay + "T22:00:00.000Z";
  await writeFile(join(dir, "issuer-TLT.bin"), bytes, { mode: 0o600 });
  await durableJSON(join(dir, "issuer-TLT.json"), { url: ETF_CASH_SOURCES.TLT, capturedAt, sha256: hash(bytes) });
  const provider = hoursFeed({ symbol: "TLT", ex: amount });
  const read = retainedSessionWitnesses(root, sources, hoursDay, true, provider.read);
  const record = await read("TLT");
  assert.deepEqual(record.sources.issuer.targetExDates, [{ session: hoursDay, amount }]);
  assert.equal(record.asTraded.length, 2);
  assert.equal(record.asTraded[0].session, hoursPrior);
  assert.equal(record.selectedBars[1].session, hoursDay);
  const requests = provider.trace.length;
  const result = await evaluatePrivateAfterClose(root, hoursDay, { sources });
  assert.equal(result.qualified, 1);
  const saved = await verifiedPrivateSession(root, [edition(hoursDay)], hoursDay, edition(hoursDay).engineVersion, verified);
  assert.equal(saved.funds.find(f => f.instrument === "TLT")?.actualDirection, "up");
  assert.deepEqual(await read("TLT"), record);
  await writeFile(join(dir, "issuer-TLT.bin"), Buffer.from(bytes.toString().replace("0.332917", "0.332912")));
  await assert.rejects(read("TLT"));
  assert.equal(provider.trace.length, requests);
});
test("hourly proofs never refill a malformed receipt or enroll from a directory unavailable on replay", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(verified) });
  const { root, dir, sources } = await hourlyFixture(t);
  const provider = hoursFeed();
  const read = retainedSessionWitnesses(root, sources, hoursDay, true, provider.read);
  await assert.rejects(retainedSessionWitnesses(root, join(root, "other"), hoursDay, true, provider.read)("QQQ"), /ledger source/);
  const file = join(dir, "QQQ-private-hours.json");
  for (const value of ["null", "false", "{}", "[]", "invalid"]) {
    await writeFile(file, value, { mode: 0o600 });
    await assert.rejects(read("QQQ"));
    assert.equal(await readFile(file, "utf8"), value);
  }
  assert.equal(provider.trace.length, 0);
});

test("a late source cannot suppress a verified fund, start unrelated requests or replace a first result",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(verified)});
  const {root,sources}=await hourlyFixture(t);
  const {closingAvailability}=await import("../lib/consensus/closing-availability.ts");
  const availability=await closingAvailability(hoursDay,async(url)=>{
    if(url.endsWith("/QQQ")){
      const catalog=await (await hoursFeed().read(url)).json();
      catalog.bars.timeframes[0].updated=verified;
      return Response.json(catalog);
    }
    return new Response(null,{status:404});
  },verified);
  const fresh=hoursFeed();
  await retainedSessionWitnesses(root,sources,hoursDay,true,fresh.read)("QQQ");
  let reads=0;
  t.mock.method(globalThis,"fetch",async()=>{reads++;throw Error("unexpected HTTP")});
  const first=await evaluatePrivateAfterClose(root,hoursDay,{sources,collect:true,availability});
  assert.deepEqual([first.qualified,first.added,first.pending.length],[1,1,4]);
  assert.ok(first.pending.every(r=>r.reason.startsWith("Waiting for")&&r.instrument!=="QQQ"));
  const file=join(root,".consensus/private-kibot/after-close",hoursDay,"QQQ.json");
  const original=await readFile(file);
  assert.equal((await evaluatePrivateAfterClose(root,hoursDay,{sources,collect:true,availability})).added,0);
  assert.equal((await evaluatePrivateAfterClose(root,hoursDay,{sources})).qualified,1);
  assert.deepEqual(await readFile(file),original);
  for(const input of [{...availability,day:hoursPrior},{...availability,checkedAt:"2026-12-15T04:21:59.999Z"}]){
    await assert.rejects(evaluatePrivateAfterClose(root,hoursDay,{sources,collect:true,availability:input}),/deliveries again/);
  }
  assert.equal(reads,0);
});

async function nativeStudyFixture(t:import("node:test").TestContext) {
  t.mock.timers.enable({apis:["Date"],now:Date.parse(verified)});
  const {root,dir,sources}=await hourlyFixture(t);
  const capturedAt = hoursDay+"T22:05:00.000Z";
  const column = (name:string, value:number[])=>({name,fullName:"performance.distributions.table."+name,value});
  const source = JSON.parse(await readFile(join(dir,"QQQ-kibot.json"),"utf8"));
  const {kibotHistorySource} = await import("../lib/consensus/kibot.ts");
  for (const fund of ["SPY","IWM","DIA","QQQ","TLT"] as const) {
    await durableJSON(join(dir,fund+"-kibot-split.json"),{
      capturedAt,source:kibotHistorySource(fund,hoursDay,hoursDay,"splits"),csv:source.csv,sha256:source.sha256});
    if(fund==="QQQ") continue;
    await durableJSON(join(dir,fund+"-kibot.json"),{...source,symbol:fund});
    const bytes = Buffer.from(JSON.stringify(fund==="SPY" || fund==="DIA" ? [{
      exDate:fund==="SPY"?"09/18/2026":"10/16/2026",dividend:fund==="SPY"?"1.888834":"0.114040",
      shortTeamCapital:"-",longTeamCapital:"-"}] : {
      exDate:column("exDate",[fund==="TLT"?20261102:20260915]),
      totalDistribution:column("totalDistribution",[fund==="TLT"?.343177:.750436])}));
    await writeFile(join(dir,"issuer-"+fund+".bin"),bytes,{mode:0o600});
    await durableJSON(join(dir,"issuer-"+fund+".json"),{url:ETF_CASH_SOURCES[fund],sha256:hash(bytes),capturedAt});
  }
  const header = "Msg Cat/Type,TransTime,SeqNum,Symbol,instrumentType,partiId,prevClosePriceDate,lastClosePrice,highPrice,lowPrice,openPrice,totalVolume,shortSaleRestrictionInd,primaryListingMarketPartiId,financialStausInd,numberOfParticipants";
  const lines=["Mon Dec 14 22:03:29 EST 2026 prod",header];
  for (const f of ["SPY","DIA","IWM"]) lines.push(
    `FractionalConsolidatedEODSummary,_16:15:00.00,_21,${f},Equity,AMEX,_,100,102,99,,5000, ,ARCA,0,16,`,
    `FractionalConsolidatedEODSummary,_20:00:20.12,_23,${f},Equity,AMEX,_,101,102,99,,5000, ,ARCA,0,16,`,
    `FractionalParticipantEODSummary,_20:00:20.12,_24,${f},Equity,ARCA,_,101,102,99,100,3000,,,,,+`);
  const raw=Buffer.from(lines.join("\r\n")+"\r\n");
  await durableJSON(join(dir,"cta.json"),{source:ctaReferenceUrl(hoursDay),capturedAt:verified,sha256:hash(raw)});
  await writeFile(join(dir,"cta-"+hash(raw)+".csv.gz"),gzipSync(raw),{mode:0o600});
  return {root,dir,sources};
}

test("a delivered final file survives an interruption before evaluation even while the provider is offline",async t=>{
  const {root}=await nativeStudyFixture(t);
  const {closingInputs}=await import("../lib/consensus/closing-inputs.ts");
  const {resumeClosingStudy}=await import("../lib/consensus/closing-resume.ts");
  await closingInputs(root,hoursDay,true);
  const requests:string[]=[];
  t.mock.method(globalThis,"fetch",async (input:string)=>{
    requests.push(new URL(input).host);
    throw Error("offline");
  });
  const resumed=await resumeClosingStudy(root,hoursDay);
  assert.equal(resumed.added,3,JSON.stringify(resumed));
  assert.deepEqual(resumed.verified,["SPY","IWM","DIA"]);
  assert.deepEqual(resumed.pending,["QQQ","TLT"]);
  assert.equal(resumed.status,"delivery_check_failed");
  assert.deepEqual(requests,["getmarkethistory.com","getmarkethistory.com"]);
});

test("a damaged retained comparison never authorizes a replacement or a qualified outcome",async t=>{
  const {root,dir}=await nativeStudyFixture(t);
  const {closingInputs}=await import("../lib/consensus/closing-inputs.ts");
  const {resumeClosingStudy}=await import("../lib/consensus/closing-resume.ts");
  await closingInputs(root,hoursDay,true);
  const sealed=["cta.json","QQQ-private-hours.json","TLT-private-hours.json"];
  for(const filename of sealed) await writeFile(join(dir,filename),"null",{mode:0o600});
  let network=0;
  t.mock.method(globalThis,"fetch",async()=>{network++;throw Error("unexpected request")});
  const result=await resumeClosingStudy(root,hoursDay);
  assert.equal(result.status,"check_originals");
  assert.deepEqual(result.verified,[]);
  assert.deepEqual(result.pending,["SPY","QQQ","IWM","DIA","TLT"]);
  assert.equal(result.added,0);
  assert.equal(network,0);
  for(const filename of sealed) assert.equal(await readFile(join(dir,filename),"utf8"),"null");
});

test("owner-started closing evaluation catches up one provider at a time without repeating raw prices or prior outcomes",async t=>{
  const {root,dir,sources}=await nativeStudyFixture(t);
  const {closingInputs,stagedClosingFolder}=await import("../lib/consensus/closing-inputs.ts");
  const {resumeClosingStudy,resumeRequestedChecks}=await import("../lib/consensus/closing-resume.ts");
  let phase=0;
  const requests:string[]=[];
  const check=async (input:string)=>{
    const url=new URL(input);
    requests.push(url.host+url.pathname);
    assert.equal(url.host,"getmarkethistory.com");
    const symbol=url.pathname.includes("TLT") || url.searchParams.get("ticker")==="TLT" ? "TLT" : "QQQ";
    const provider=hoursFeed({symbol,delayed:phase===0 || (phase===1 && symbol==="TLT")});
    const r=await provider.read(input);
    if(!url.pathname.startsWith("/api/v1/stocks/")) return r;
    const c=await r.json();
    c.bars.timeframes[0].updated=verified;
    return Response.json(c);
  };
  t.mock.method(globalThis,"fetch",check);
  assert.equal((await resumeRequestedChecks(root)).status,"no_requests");
  await assert.rejects(resumeClosingStudy(root,hoursDay),/requested|ENOENT/);
  await assert.rejects(closingInputs(root,"2026-12-24",true));
  assert.equal(requests.length,0);
  const saved=await closingInputs(root,hoursDay,true);
  assert.equal(saved.body.funds.length,5);
  assert.deepEqual(saved,await closingInputs(root,hoursDay,false));
  assert.equal(requests.length,0);
  const first=await evaluatePrivateAfterClose(root,hoursDay,{sources});
  assert.equal(first.added,3,JSON.stringify(first.pending));
  await saveClosingCheck(root,hoursDay,first.edition);
  const spy=join(root,".consensus/private-kibot/after-close",hoursDay,"SPY.json");
  const earlier=await readFile(spy);
  const waiting=await resumeRequestedChecks(root);
  assert.equal(waiting.status,"waiting");
  assert.deepEqual(requests.map(p=>p.split("/").at(-1)).sort(),["QQQ","TLT"]);
  phase=1;
  const partial=await resumeClosingStudy(root,hoursDay);
  assert.equal(partial.added,1,JSON.stringify(partial));
  assert.deepEqual(partial.pending,["TLT"]);
  const mark=requests.length;
  phase=2;
  const complete=await resumeRequestedChecks(root);
  assert.equal(complete.status,"complete",JSON.stringify(complete));
  assert.equal(complete.results?.[0]?.added,1);
  assert(!requests.slice(mark).some(p=>p.includes("QQQ")));
  assert(!requests.some(p=>!p.startsWith("getmarkethistory.com/")));
  const total=requests.length;
  const ledger=join(root,".consensus/private-kibot/after-close",hoursDay);
  const last=JSON.parse(await readFile(join(ledger,"TLT.json"),"utf8"));
  const replay=await evaluatePrivateAfterClose(root,hoursDay,join(ledger,hoursDay+"-"+last.proofDigest+".json"));
  assert.equal(replay.qualified,5,JSON.stringify(replay.pending));
  assert.equal(replay.added,0);
  // Crash after writing the ledger but before the first board receipt. Reopen
  // sealed originals without requiring availability or reacquiring any of them.
  await rm(join(root,".consensus/private-research/closing-checks",hoursDay+".json"));
  const recovered=await resumeClosingStudy(root,hoursDay);
  assert.equal(recovered.added,0);
  assert.deepEqual(recovered.pending,[]);
  assert.deepEqual((await resumeClosingStudy(root,hoursDay)).pending,[]);
  assert.equal((await resumeRequestedChecks(root)).remaining,0);
  assert.equal(total,requests.length);
  assert.deepEqual(await readFile(spy),earlier);
  const proof=await readFile(join(stagedClosingFolder(root),hoursDay+".json"),"utf8");
  assert.doesNotMatch(proof,/returnPct|firstTrade|price|\\.csv|cashHistory|apiKey/i);
  const split=join(dir,"TLT-kibot-split.json");
  const v=JSON.parse(await readFile(split,"utf8"));
  await durableJSON(split,{...v,capturedAt:clock(hoursDay).openAt});
  await assert.rejects(closingInputs(root,hoursDay,true),/TLT/);
  assert.equal(total,requests.length);
});

test("an unpublished ETF does not block the remaining closing pairs or seal a partial request", async t => {
  const {root,dir}=await nativeStudyFixture(t);
  const {closingInputs,readClosingTask}=await import("../lib/consensus/closing-inputs.ts");
  const csv=JSON.parse(await readFile(join(dir,"SPY-kibot.json"),"utf8")).csv;
  for (const file of ["SPY-kibot.json","QQQ-kibot-split.json","TLT-kibot.json","TLT-kibot-split.json"])
    await rm(join(dir,file));
  const calls:string[]=[];
  let late=true;
  t.mock.method(globalThis,"fetch",async (input:string)=>{
    const url=new URL(input), fund=url.searchParams.get("symbol")!;
    assert.equal(url.host,"api.kibot.com");
    calls.push(fund+(url.searchParams.has("splitadjusted")?" split":" raw"));
    if (late && fund!=="TLT") return new Response("405 Data Not Found.\r\nNo data found for the specified period");
    return new Response(csv);
  });
  const failure=await closingInputs(root,hoursDay,true).catch(e=>e);
  assert.deepEqual(calls,["SPY raw","QQQ split","TLT raw","TLT split"]);
  assert.equal(failure.name,"PendingClosingInputs");
  assert.deepEqual(failure.matched,["IWM","DIA","TLT"]);
  assert.deepEqual(failure.pending,[{fund:"SPY",day:hoursDay,basis:"as-traded"},{fund:"QQQ",day:hoursDay,basis:"split-only"}]);
  assert.equal(await readClosingTask(root,hoursDay),null);
  await assert.rejects(closingInputs(root,hoursDay,false),/No private closing study/);
  assert.equal(calls.length,4);
  late=false;
  const proof=await closingInputs(root,hoursDay,true);
  assert.equal(proof.body.funds.length,5);
  assert.deepEqual(calls.slice(4),["SPY raw","QQQ split"]);
  assert.deepEqual(await closingInputs(root,hoursDay,false),proof);
  assert.equal(calls.length,6);
});

test("a transport failure, missing route or malformed response blocks further guest reads",async t=>{
  const {root,dir}=await nativeStudyFixture(t);
  const {closingInputs,readClosingTask}=await import("../lib/consensus/closing-inputs.ts");
  for(const f of ["SPY","QQQ"])await rm(join(dir,f+"-kibot.json"));
  let status=200, calls=0;
  t.mock.method(globalThis,"fetch",async ()=>{
    calls++;
    return new Response("untrusted provider error",{status});
  });
  for (status of [200,404,429,503]) {
    const before=calls;
    await assert.rejects(closingInputs(root,hoursDay,true),/Check SPY/);
    assert.equal(calls,before+1);
    assert.equal(await readClosingTask(root,hoursDay),null);
  }
});

test("staged raw inputs must match split-only controls. Invalid saved data never starts a new guest call",async t=>{
  const {root,dir}=await nativeStudyFixture(t);
  const {captureClosingPair,closingInputs}=await import("../lib/consensus/closing-inputs.ts");
  const {independentRequests}=await import("../lib/consensus/closing-resume.ts");
  const file=join(dir,"QQQ-kibot-split.json");
  const v=JSON.parse(await readFile(file,"utf8"));
  const csv="12/14/2026,100.02,102,99,101,300\n";
  await durableJSON(file,{...v,csv,sha256:hash(csv)});
  let network=0;
  t.mock.method(globalThis,"fetch",async()=>{network++;throw Error("No network expected")});
  await assert.rejects(captureClosingPair(dir,"QQQ",hoursDay,true,"2099-12-14T23:59:00.000Z"),/completed/);
  await assert.rejects(captureClosingPair(dir,"QQQ",hoursDay,true),/disagree/);
  await durableJSON(file,false);
  await assert.rejects(captureClosingPair(dir,"QQQ",hoursDay,true),/Invalid original/);
  await assert.rejects(closingInputs(root,hoursDay,true),/QQQ/);
  const allowed=independentRequests(hoursDay,fetch,AbortSignal.timeout(3000));
  for(const u of ["https://api.kibot.com/","https://getmarkethistory.com/query/v1/other",ctaReferenceUrl(hoursPrior)])
    assert.throws(()=>allowed(u),/Unexpected/);
  assert.throws(()=>allowed(ctaReferenceUrl(hoursDay),{method:"POST"}),/Unexpected/);
  assert.equal(network,0);
});
