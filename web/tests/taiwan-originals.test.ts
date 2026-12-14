import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collectTaiwanForPublication, TWSE_SERIES, twseURL } from "../lib/consensus/taiwan.ts";
import {verifyCollectedSources} from "../lib/consensus/history.ts";
import type {Snapshot} from "../lib/consensus/types.ts";
import { extractTaiwanReturn, verifyTaiwanOriginal } from "../lib/consensus/taiwan-originals.ts";

const at = "2026-11-04T06:00:00.000Z", directory = ".consensus/private-twse-taiex-return/v1";
const rows = ["80", "100", "125"].map((value, i) => ({ Date: "115110" + (i+2), TAIEXTotalReturnIndex: value }));
const url = twseURL(TWSE_SERIES[1]);
async function capture(root?: string, retrievedAt = at, data = rows) {
  const text = JSON.stringify(data), sha256 = createHash("sha256").update(text).digest("hex");
  const signals = await collectTaiwanForPublication(async request => {
    if (request !== url) throw Error("Other feeds not requested for this test");
    return { text, sha256, retrievedAt };
  }, () => retrievedAt, root);
  return { cutoff: retrievedAt, signals: signals.filter(s => s.id === TWSE_SERIES[1].id) };
}
async function isolated(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "daily-taiwan-original-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}

test("only a retained MFI94U return can verify, preserving public observations, unknown publication time and attribution", async () => {
  await isolated(async root => {
    const unretained = await capture();
    assert.equal(await verifyTaiwanOriginal(root, unretained, "SPY"), false);
    assert.deepEqual(await readdir(root), []);
    const issued = await capture(root);
    assert.deepEqual(issued, unretained);
    assert.deepEqual(extractTaiwanReturn(issued, "SPY"), {
      releaseKey: "twse-taiex-return:SPY:2026-11-04", from: "2026-11-03", through: "2026-11-04",
      receivedAt: at, releasedAt: null, sourceHash: issued.signals[0].source.sha256, value: 25, direction: 1,
    });
    for (const instrument of ["SPY", "MARKET", "QQQ", "IWM", "DIA"] as const)
      assert.equal(await verifyTaiwanOriginal(root, issued, instrument), true);
    assert.equal(extractTaiwanReturn(issued, "TLT"), null);
    assert.equal(await verifyTaiwanOriginal(root, issued, "TLT"), false);
    const next = await capture(root, "2026-11-04T07:00:00.000Z", [...rows.slice(0,2), { ...rows[2], TAIEXTotalReturnIndex: "75" }]);
    assert.equal(extractTaiwanReturn(next, "SPY")?.direction, -1);
    assert.equal(extractTaiwanReturn(next, "SPY")?.releaseKey, extractTaiwanReturn(issued, "SPY")?.releaseKey);
    assert.equal(await verifyTaiwanOriginal(root, issued, "SPY"), true);
    assert.equal(await verifyTaiwanOriginal(root, next, "SPY"), true);
    assert.deepEqual(await readdir(join(root, ".consensus")), ["private-twse-taiex-return"]);
    await rm(join(root, directory, "bodies", issued.signals[0].source.sha256 + ".json"));
    assert.equal(await verifyTaiwanOriginal(root, issued, "SPY"), false);
    assert.equal(await verifyTaiwanOriginal(root, next, "SPY"), true);
  });
});

test("require completed Taiwan session, two native dates, fresh value and receipt by the issue cutoff", async () => {
  await isolated(async root => {
    const early = await capture(root, "2026-11-04T05:29:59.999Z");
    assert.equal(early.signals[0].status, "available");
    assert.equal(extractTaiwanReturn(early, "QQQ"), null);
    assert.deepEqual(await readdir(root), []);
    const single = await capture(root, at, rows.slice(-1));
    assert.equal(extractTaiwanReturn(single, "QQQ"), null);
    assert.equal(await verifyTaiwanOriginal(root, single, "QQQ"), false);
    const issued = await capture(root, "2026-11-04T05:30:00.000Z");
    assert.equal(await verifyTaiwanOriginal(root, issued, "QQQ"), true);
    for (const cutoff of [early.cutoff, "2026-11-11T00:00:00.001Z"])
      assert.equal(await verifyTaiwanOriginal(root, { ...issued, cutoff }, "QQQ"), false);
    assert.equal(await verifyTaiwanOriginal(root, { ...issued, cutoff: "2026-11-11T00:00:00.000Z" }, "QQQ"), true);
    const later = await capture(root, at);
    assert.equal(await verifyTaiwanOriginal(root, { ...later, signals: [issued.signals[0], later.signals[0]] }, "QQQ"), false);
  });
});

test("replay rejects changed series, licence, clock, cohort, receipt metadata and similarly named price feed", async () => {
  await isolated(async root => {
    const issued = await capture(root);
    const signal = issued.signals[0];
    for (const altered of [
      { ...signal, series: [{ ...signal.series[0], value: 85 }, ...signal.series.slice(1)] },
      { ...signal, source: { ...signal.source, attribution: "TWSE" } },
      { ...signal, source: { ...signal.source, url: twseURL(TWSE_SERIES[0]) } },
      { ...signal, source: { ...signal.source, releasedAt: "2026-11-04T05:30:00.000Z" } },
      { ...signal, source: { ...signal.source, retrievedAt: "2026-11-04T05:59:59.999Z" } },
      { ...signal, instruments: signal.instruments.slice(1) },
      { ...signal, collectionNote: "old data" },
    ]) assert.equal(await verifyTaiwanOriginal(root, { ...issued, signals: [altered] }, "MARKET"), false);
    const dir = join(root, directory, "deliveries");
    const file = join(dir, (await readdir(dir))[0]);
    const original = JSON.parse(await readFile(file, "utf8"));
    assert.equal(original.url, url);
    const draft:Snapshot={...issued,schemaVersion:1,issuedAt:at,id:at.replace(/[:.]/g,"-"),
      engineVersion:"consensus-rules-2.0.0",origin:"prospective",catalysts:[],collectionErrors:[],sourcesAttempted:1};
    await verifyCollectedSources(root,draft);
    for (const altered of [
      { ...original, url: twseURL(TWSE_SERIES[0]) },
      { ...original, receivedAt: "2026-11-04T05:59:00.000Z" },
      { ...original, bytes: 1 },
      { ...original, sha256: "1".repeat(64) },
      { ...original, extra: "unknown" },
    ]) {
      await writeFile(file, JSON.stringify(altered));
      assert.equal(await verifyTaiwanOriginal(root, issued, "DIA"), false);
      await assert.rejects(verifyCollectedSources(root,draft),/Taiwan daily return/);
      assert.deepEqual(JSON.parse(await readFile(file, "utf8")), altered);
    }
  });
});

import { SourceChallengeError, SourceTransportError } from "../lib/consensus/source-failure.ts";

test("a broken public Taiwan connection retries the same URL once and retains the successful clock for every equity",async()=>{
  await isolated(async root=>{
    const text=JSON.stringify(rows), sha256=createHash("sha256").update(text).digest("hex");
    const requests:string[]=[];
    const signals=await collectTaiwanForPublication(async request=>{
      if(request!==url)throw Error("Other feeds unavailable");
      requests.push(request);
      if(requests.length===1)throw new SourceTransportError("Source connection interrupted");
      return {text,sha256,retrievedAt:at};
    },()=>at,root);
    assert.deepEqual(requests,[url,url]);
    const snapshot={cutoff:at,signals};
    for(const fund of ["MARKET","SPY","QQQ","IWM","DIA"] as const) {
      assert.equal(extractTaiwanReturn(snapshot,fund)?.receivedAt,at);
      assert.ok(await verifyTaiwanOriginal(root,snapshot,fund));
    }
    assert.equal(await verifyTaiwanOriginal(root,snapshot,"TLT"),false);
  });
});

test("an interrupted retry, a response, a challenge or bad data cannot trigger more reads", async()=>{
  await isolated(async root=>{
    for(const [failure,count] of [
      [new SourceTransportError("Source connection failed"),2],
      [new SourceTransportError("Source HTTP 429"),1],
      [new SourceChallengeError("Access challenge"),1],
      [new Error("Invalid OHLC response"),1],
      [null,1],
    ] as const) {
      let attempts=0;
      const signals=await collectTaiwanForPublication(async request=>{
        if(request!==url)throw Error("Other feeds unavailable");
        attempts++;
        if(failure)throw failure;
        return {text:"{}",retrievedAt:at,sha256:createHash("sha256").update("{}").digest("hex")};
      },()=>at,root);
      assert.equal(attempts,count);
      assert.equal(extractTaiwanReturn({signals,cutoff:at},"SPY"),null);
      assert.equal(await verifyTaiwanOriginal(root,{signals,cutoff:at},"SPY"),false);
    }
    assert.deepEqual(await readdir(root),[]);
  });
});
