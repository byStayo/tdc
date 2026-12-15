import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectEtfFlows, refreshEtfFlows, ETF_FLOW_LICENSE, ETF_FLOW_URL, validateEtfFlows } from "../lib/consensus/etf-flows.ts";
import { replayFlowPeers } from "../lib/consensus/etf-flow-peers.ts";
import { etfFlowStudy, flowEligibleForSession } from "../lib/consensus/etf-flow-study.ts";
import { digest, observationDigest } from "../lib/consensus/history.ts";
import { recordPreopenReceipt } from "../lib/consensus/preopen-receipt.ts";
import type { Signal, Snapshot } from "../lib/consensus/types.ts";
import { fixture } from "./fixtures/etf-flows.ts";

const at = "2026-11-06T22:00:00.000Z";
function aggregate() {
  const sample = fixture();
  const row = (ticker: string, category: string, usd: number) => ({
    ...sample.funds[0], ticker, category, page: "https://etfiq.com/funds/" + ticker.toLowerCase(),
    flowUsd: usd, flowPctOfStartNetAssets: usd / 100_000_000,
  });
  const funds = [row("QQQ", "Stocks", 100_000_000), row("X", "Stocks", -20_000_000),
    row("Y", "Stocks", 0), row("Z", "Stocks", 30_000_000), row("TLT", "Bonds", 0),
    row("B", "Bonds", 20_000_000), row("A", "Allocation", 20_000_000),
    { ...sample.funds[3], category: "Stocks" }];
  return { ...sample, funds, total: { funds: 7, flowUsd: 150_000_000, roundTripUsd: 0, heldFunds: 1 } };
}
function reader(problem?: "date" | "mismatch" | "duplicate" | "licence" | "span" | "reason" | "issuer" | "unknown", clock = at) {
  return async (url: string) => {
    const input = aggregate(), fund = url.includes("qqq.json") ? "QQQ" : "TLT";
    const broken = fund === "QQQ" ? problem : undefined;
    const row = input.funds.find(f => f.ticker === fund)!;
    const issuer = fund === "QQQ" ? "Invesco" : "iShares";
    const day = { d: input.asOf, navDate: "2026-11-05", flow: broken === "mismatch" ? 0 : row.flowUsd, src: "history", house: issuer,
      ...(broken === "span" && {spanDays: 2}), ...(broken === "reason" && {why: "count not read"}), ...(broken === "unknown" && {excluded: true}) };
    const text = JSON.stringify(url === ETF_FLOW_URL ? input : {
      schemaVersion: 3, asOf: broken === "date" ? "2026-11-05" : input.asOf, ticker: fund, category: row.category,
      issuer: broken === "issuer" ? "Unrelated issuer" : issuer, coverage: "daily", seriesId: fund === "QQQ" ? "S000101292" : "S000004360",
      cite: { ...input.cite, page: row.page, methodology: "https://etfiq.com/methodology/flows", license: broken === "licence" ? "unknown" : ETF_FLOW_LICENSE },
      daily: broken === "duplicate" ? [day, day] : [day], netAssets: { excludedFromEvidence: 98765432 },
    });
    return { text, sha256: createHash("sha256").update(text).digest("hex"), retrievedAt: clock };
  };
}

test("two native files fix the signed peer group, null/zero handling, first clock and next eligible day", async () => {
  const root = await mkdtemp(join(tmpdir(), "tdc-flow-"));
  try {
    const rows = await collectEtfFlows(reader(), () => at, root), qqq = rows.find(s => s.id === "etfiq-flow-QQQ")!;
    const tlt = rows.find(s => s.id === "etfiq-flow-TLT")!;
    validateEtfFlows(qqq, at);
    assert.deepEqual(await replayFlowPeers(root, qqq, "QQQ", at), { candidate: 1, control: 0 });
    assert.deepEqual(await replayFlowPeers(root, tlt, "TLT", at), { candidate: 0, control: 1 });
    assert.equal(qqq.etfFlowPeers!.creations, 1);
    assert.equal(qqq.etfFlowPeers!.redemptions, 1);
    assert.equal(qqq.etfFlowPeers!.flat, 1);
    assert.ok(flowEligibleForSession(qqq, "2026-11-09"));
    assert.equal(flowEligibleForSession(qqq, "2026-11-10"), false);
    const wrongNav = structuredClone(qqq); wrongNav.etfFlowPeers!.navDate = "2026-11-04";
    assert.equal(flowEligibleForSession(wrongNav, "2026-11-09"), false);
    const later = "2026-11-08T03:00:00.000Z";
    const again = (await collectEtfFlows(reader(undefined, later), () => later, root)).find(s => s.id === qqq.id)!;
    assert.deepEqual(again.etfFlowPeers, qqq.etfFlowPeers);
    assert.throws(() => validateEtfFlows(qqq, "2026-11-06T21:59:59.999Z"));
    const file = join(root, ".consensus/private-etfiq-flow-peers/v1", qqq.source.sha256!, "aggregate.json");
    const raw = await readFile(file, "utf8");
    assert.doesNotMatch(raw, /startNetAssets|sharesOutstanding|98765432/);
    const changed = JSON.parse(raw); changed.value.peers.Stocks.find(([ticker]: [string]) => ticker === "X")[1] = 1;
    await writeFile(file, JSON.stringify(changed), { mode: 0o600 });
    await assert.rejects(replayFlowPeers(root, qqq, "QQQ", at), /differ/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("an inconsistent history withholds that comparison and preserves independent fund checks and original public context", async () => {
  const root = await mkdtemp(join(tmpdir(), "tdc-flow-bad-"));
  try {
    for (const invalid of ["date", "mismatch", "duplicate", "licence", "span", "reason", "issuer", "unknown"] as const) {
      const rows = await collectEtfFlows(reader(invalid), () => at, root);
      const qqq = rows.find(s => s.id === "etfiq-flow-QQQ")!;
      assert.equal(qqq.etfFlowPeers, undefined); assert.equal(qqq.series[0].value, 100_000_000);
      assert.ok(rows.find(s => s.id === "etfiq-flow-TLT")!.etfFlowPeers);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("material edition identity counts changed peer flows, ignoring new download clocks and file hashes", async () => {
  const root = await mkdtemp(join(tmpdir(), "tdc-flow-edition-"));
  try {
    const data = JSON.parse(await readFile(new URL("../public/consensus/2026-11-06T17-01-48-890Z.json", import.meta.url), "utf8")) as Snapshot;
    const signals = await collectEtfFlows(reader(), () => at, root);
    const before = observationDigest({ ...data, signals });
    const qqq = signals.find(s => s.id === "etfiq-flow-QQQ")!;
    Object.assign(qqq.etfFlowPeers!, {observedThrough: "2026-11-07T03:00:00.000Z", historySha256: "b".repeat(64), seal: "c".repeat(64)});
    assert.equal(observationDigest({ ...data, signals }), before);
    qqq.etfFlowPeers!.redemptions++;
    assert.notEqual(observationDigest({ ...data, signals }), before);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("registered flow comparisons enroll once in the public pre-open verification path and require an eligible receipt", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-forward-flow-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const day = "2027-01-11", captured = "2027-01-08T22:00:00.000Z";
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-07T17:00:00.000Z") });
  await etfFlowStudy.register(root);
  t.mock.timers.setTime(Date.parse(captured));
  const signals = await collectEtfFlows(async url => {
    const doc = await reader(undefined, captured)(url);
    const text = doc.text.replaceAll("2026-11-06", "2027-01-08").replaceAll("2026-11-05", "2027-01-07");
    return { text, retrievedAt: captured, sha256: createHash("sha256").update(text).digest("hex") };
  }, () => captured, root);
  const issuedAt = day + "T13:01:00.000Z", id = issuedAt.replace(/[:.]/g, "-");
  const snapshot: Snapshot = { id, issuedAt, cutoff: issuedAt, signals, catalysts: [], sourcesAttempted: 3,
    collectionErrors: [], schemaVersion: 1, engineVersion: "consensus-rules-2.0.0", origin: "prospective" };
  const archive = Buffer.from(JSON.stringify(snapshot)), index = Buffer.from(JSON.stringify([{
    id, issuedAt, engineVersion: snapshot.engineVersion, sha256: digest(snapshot),
  }]));
  const dir = join(root, "public/consensus");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, id + ".json"), archive); await writeFile(join(dir, "index.json"), index);
  await writeFile(join(dir, "outcomes.json"), "[]");
  t.mock.timers.setTime(Date.parse(day + "T13:03:00.000Z"));
  await assert.rejects(etfFlowStudy.enroll(root, day, id), /receipt/);
  await recordPreopenReceipt(root, day, id, archive, index, day + "T13:02:00.000Z");
  assert.equal((await etfFlowStudy.enroll(root, day, id)).enrolled, 2);
  await etfFlowStudy.enroll(root, day, id);
  const event = JSON.parse(await readFile(join(root, ".consensus/private-etfiq-flow-study/v1/QQQ/events", id + ".json"), "utf8"));
  assert.deepEqual([event.value.phase, event.value.id, event.value.candidate, event.value.control, event.value.prediction],
    ["train", "etfiq:QQQ:2027-01-08", 1, 0, null]);
  t.mock.timers.setTime(Date.parse(day + "T14:30:00.000Z"));
  assert.equal((await etfFlowStudy.enroll(root, day, id)).status, "outside_preopen");
});

test("an intervening release preserves both fixed flow dates and only one counted fund", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-two-counts-"));
  t.after(() => rm(root, {recursive:true, force:true}));
  const {verifyFlowUpdates, withFlowUpdates} = await import("../lib/consensus/etf-flow-peers.ts");
  const {latestFlow} = await import("../lib/consensus/etf-flow-window.ts");
  const {dailyPoint} = await import("../lib/consensus/daily-rule-features.ts");
  const {verifyDailyPoint} = await import("../lib/consensus/daily-rule-trials.ts");
  const reference = JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8")) as Snapshot;
  const make = async (update:boolean, revision=false, absent=false) => {
    const date = update ? "2026-12-11":"2026-12-10", nav = update ? "2026-12-10":"2026-12-09";
    const issuedAt = update ? "2026-12-14T12:40:00.000Z":"2026-12-13T12:40:00.000Z";
    const rows = await collectEtfFlows(async url => {
      const source = await reader(undefined,issuedAt)(url);
      const doc = JSON.parse(source.text.replaceAll("2026-11-06",date).replaceAll("2026-11-05",nav));
      if (update) {
        if (url === ETF_FLOW_URL) {
          doc.funds[0].flowUsd = -100000000;
          doc.funds[0].flowPctOfStartNetAssets = -1;
          doc.total.flowUsd -= 200000000;
        } else {
          if (!absent) doc.daily.unshift({...doc.daily[0],d:"2026-12-10",navDate:"2026-12-09",
            flow:doc.daily[0].flow + (revision && doc.ticker === "QQQ" ? 1:0)});
          if (doc.ticker==="QQQ") doc.daily.at(-1).flow *= -1;
        }
      }
      const text = JSON.stringify(doc);
      return { text, sha256:createHash("sha256").update(text).digest("hex"), retrievedAt:issuedAt };
    }, () => issuedAt, root);
    const signals = [...reference.signals.filter(s=>!s.id.startsWith("etfiq-flow-")), ...rows];
    return {...reference,issuedAt,id:issuedAt.replace(/[:.]/g,"-"),cutoff:issuedAt,signals};
  };
  const fund = (s:Snapshot) => s.signals.find(x=>x.id==="etfiq-flow-QQQ")!;
  const first = await make(false), next = await make(true);
  const before = digest(first), both = await withFlowUpdates(root,next,first), target = "2026-12-14";
  const row = fund(both);
  assert.equal(digest(first),before);
  assert.equal(row.source.observedAt,"2026-12-10");
  assert.equal(row.etfFlowUpdate?.date,"2026-12-11");
  assert.equal(row.source.retrievedAt,fund(first).source.retrievedAt);
  assert.equal(both.signals.length,next.signals.length);
  assert.deepEqual(latestFlow(row),fund(next));
  assert.equal(flowEligibleForSession(latestFlow(row),target),true);
  assert.equal(flowEligibleForSession(row,target),false);
  const point = dailyPoint(both,"fund-creation","QQQ",target);
  assert.equal(point?.candidate,1);
  assert.equal(latestFlow(row).series[0].value,-100000000);
  await verifyDailyPoint(root,both,point!);
  validateEtfFlows(row,both.cutoff,both.issuedAt);
  await verifyFlowUpdates(root,both,first);
  const repeat = await withFlowUpdates(root,next,both);
  await verifyFlowUpdates(root,repeat,both);
  assert.equal(observationDigest(repeat),observationDigest(both));
  const substituted=structuredClone(both);
  substituted.signals.find(s=>s.id==="etfiq-flow-MARKET")!.source.sha256="b".repeat(64);
  await assert.rejects(verifyFlowUpdates(root,substituted,first),/ETFIQ/);
  const detached=structuredClone(next);
  fund(detached).source.sha256="c".repeat(64);
  await assert.rejects(verifyFlowUpdates(root,detached,first),/ETFIQ/);
  const clock = structuredClone(both);
  fund(clock).etfFlowUpdate!.retrievedAt="2026-12-14T12:41:00.000Z";
  assert.equal(observationDigest(clock),observationDigest(both));
  assert.throws(()=>validateEtfFlows(fund(clock),both.cutoff));
  const tampered=structuredClone(both);
  fund(tampered).etfFlowUpdate!.roundTrip++;
  assert.notEqual(observationDigest(tampered),observationDigest(both));
  await assert.rejects(verifyFlowUpdates(root,tampered,first),/confirm/);
  await assert.rejects(verifyFlowUpdates(root,both,next),/base issue/);
  const shifted={...both,cutoff:"2026-12-14T22:40:00.000Z",issuedAt:"2026-12-14T22:40:00.000Z"};
  assert.throws(()=>validateEtfFlows(row,shifted.cutoff),/window/);
  assert.deepEqual(fund(await withFlowUpdates(root,shifted,both)),fund(next));
  const revised = await withFlowUpdates(root,await make(true,true),first);
  assert.equal(fund(revised).etfFlowUpdate,undefined);
  assert.equal(fund(revised).source.observedAt,"2026-12-11");
  assert.ok(revised.signals.find(s=>s.id==="etfiq-flow-TLT")?.etfFlowUpdate);
  assert.equal(fund(await withFlowUpdates(root,await make(true,false,true),first)).etfFlowUpdate,undefined);
  const failed = structuredClone(both);
  fund(failed).collectionNote="Transport failure";
  assert.equal(fund(await withFlowUpdates(root,failed,both)).etfFlowUpdate,undefined);
  await rm(join(root,".consensus/private-etfiq-flow-peers/v1",row.source.sha256!,"aggregate.json"));
  await assert.rejects(verifyFlowUpdates(root,both,first));
  assert.deepEqual(fund(await withFlowUpdates(root,next,first)),fund(next));
});

test("an interrupted fund history retries that history alone and preserves the required private confirmation", async t => {
  const {SourceTransportError} = await import("../lib/consensus/source-failure.ts");
  const root = await mkdtemp(join(tmpdir(), "tdc-peer-retry-"));
  t.after(() => rm(root, {recursive:true, force:true}));
  const source = reader(), attempts = new Map<string, number>();
  const rows = await collectEtfFlows(async url => {
    attempts.set(url, (attempts.get(url) || 0) + 1);
    if (url.includes("qqq.json") && attempts.get(url) === 1) throw new SourceTransportError("Source connection failed");
    return source(url);
  }, () => at, root);
  assert.equal(attempts.get(ETF_FLOW_URL), 1);
  assert.deepEqual([...attempts.values()].sort(), [1, 1, 2]);
  for (const ticker of ["QQQ", "TLT"] as const) {
    const fund = rows.find(s => s.id === "etfiq-flow-" + ticker)!;
    assert.ok(fund.etfFlowPeers);
    validateEtfFlows(fund, at);
    await replayFlowPeers(root, fund, ticker, at);
  }
});

test("a missing listing can only confirm the original fixed count through a fresh unchanged fund history", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-pending-count-"));
  t.after(() => rm(root, {recursive:true,force:true}));
  const before = "2026-12-13T12:40:00.000Z", today = "2026-12-14T12:40:00.000Z";
  const read = (at:string, problem?: "mismatch"|"span"|"date") => async (url:string) => {
    const later = at === today && !url.endsWith("/qqq.json");
    const original = await reader(problem, at)(url);
    const body = JSON.parse(original.text.replaceAll("2026-11-06",later ? "2026-12-11" : "2026-12-10")
      .replaceAll("2026-11-05",later ? "2026-12-10" : "2026-12-09"));
    if (later && url === ETF_FLOW_URL) {
      const missing = body.funds.shift();
      body.total.flowUsd -= missing.flowUsd;
      body.total.funds--;
    }
    const text = JSON.stringify(body);
    return {text,sha256:createHash("sha256").update(text).digest("hex"),retrievedAt:at};
  };
  const signals = await collectEtfFlows(read(before),()=>before,root);
  const previous = {issuedAt:before,cutoff:before,signals,collectionErrors:[]} as unknown as Snapshot;
  const q = (rows:Signal[]) => rows.find(s=>s.id==="etfiq-flow-QQQ")!;
  assert(q(signals).etfFlowPeers);
  const fresh = await collectEtfFlows(read(today),()=>today,root,previous);
  assert.equal(q(fresh).status,"available");
  assert.deepEqual(q(fresh),q(signals));
  assert.equal(q(fresh).source.observedAt,"2026-12-10");
  await replayFlowPeers(root,q(fresh),"QQQ",today);
  const {verifyFlowUpdates}=await import("../lib/consensus/etf-flow-peers.ts");
  const scoped=await refreshEtfFlows(previous,read(today),()=>today,root);
  assert.deepEqual(q(scoped.signals),q(signals),"a scoped refresh also needs the issuer confirmation");
  await verifyFlowUpdates(root,scoped,previous);
  for(const problem of ["mismatch","span","date"] as const)
    assert.equal(q((await refreshEtfFlows(previous,read(today,problem),()=>today,root)).signals).status,"unavailable");
  const aggregate=scoped.signals.find(s=>s.id==="etfiq-flow-MARKET")!;
  const path=join(root,".consensus/private-etfiq-flow-peers/v1",aggregate.source.sha256!);
  const {readdir}=await import("node:fs/promises");
  const proofFiles=(await readdir(path)).filter(n=>n.endsWith("-confirmed.json"));
  assert.equal(proofFiles.length,1);
  const proof=join(path,proofFiles[0]),raw=await readFile(proof,"utf8");
  const carried={...scoped,signals:fresh};
  const forged=structuredClone(carried);
  q(forged.signals).metrics[1].value++;
  await assert.rejects(verifyFlowUpdates(root,forged,previous),/ETFIQ/);
  await assert.rejects(verifyFlowUpdates(root,carried),/ETFIQ/);
  await rm(proof);
  await assert.rejects(verifyFlowUpdates(root,carried,previous),/ETFIQ/);
  const changed=JSON.parse(raw);
  changed.at="2026-12-14T12:45:00.000Z";
  await writeFile(proof,JSON.stringify(changed),{mode:0o600});
  await assert.rejects(verifyFlowUpdates(root,carried,previous),/ETFIQ/);
  await writeFile(proof,raw);
  await verifyFlowUpdates(root,carried,previous);
  const anotherVisit=structuredClone(carried);
  anotherVisit.cutoff=anotherVisit.issuedAt="2026-12-14T12:50:00.000Z";
  anotherVisit.signals.find(s=>s.id==="etfiq-flow-MARKET")!.source.retrievedAt=anotherVisit.cutoff;
  await assert.rejects(verifyFlowUpdates(root,anotherVisit,previous),/ETFIQ/);
  const badMarket=structuredClone(carried);
  badMarket.signals.find(s=>s.id==="etfiq-flow-MARKET")!.source.sha256="b".repeat(64);
  await assert.rejects(verifyFlowUpdates(root,badMarket,previous),/ETFIQ/);
  for (const error of ["mismatch","span","date"] as const)
    assert.equal(q(await collectEtfFlows(read(today,error),()=>today,root,previous)).status,"unavailable");
  for (const prior of [undefined,{...previous,issuedAt:"2026-12-10T12:40:00.000Z"},
    {...previous,signals:[{...q(signals),collectionNote:"Unavailable"}]}])
    assert.equal(q(await collectEtfFlows(read(today),()=>today,root,prior)).status,"unavailable");
});
