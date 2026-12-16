import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { macro } from "../lib/consensus/collector.ts";
import { effectiveStatus } from "../lib/consensus/engine.ts";
import { fedMarketProviders } from "../lib/consensus/fed-market-data.ts";
import { digest } from "../lib/consensus/history.ts";
import { retainLastKnown } from "../lib/consensus/last-known.ts";
import { collectionCounts } from "../lib/consensus/private-collection-status.ts";
import { SourceTransportError } from "../lib/consensus/source-failure.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const archive = (id: string): Snapshot => JSON.parse(readFileSync(
  new URL("../public/consensus/" + id + ".json", import.meta.url), "utf8"));
const previous = archive("2026-11-24T15-08-52-845Z");
const late = archive("2026-11-24T17-57-47-648Z");
const keys = ["DGS10", "DGS30", "DGS2"] as const;
const curves = (snap: Snapshot) => keys.map(key => snap.signals.find(s => s.id === "fred-" + key)!);
const head = "Unit:,Percent:_Per_Year,Percent:_Per_Year,Percent:_Per_Year\nTime Period,RIFLGFCY10_N.B,RIFLGFCY30_N.B,RIFLGFCY02_N.B\n";
const row = (snap: Snapshot) => [curves(snap)[0].source.observedAt, ...curves(snap).map(s => s.series.at(-1)!.value)].join(",");
const oldBoard = head + row(late);

test("the November 24 fallback had three older observations even though all three were available", () => {
  const r = collectionCounts(previous, late, {
    draft: ".consensus/last-collection.json", baseEdition: previous.id, sha256: digest(late),
    available: 113, signals: 142
  }, late.issuedAt);
  assert.equal(r.lost, 1);
  assert.equal(r.available, 113);
  assert.deepEqual(r.older.map(s => s.id).sort(), keys.map(k => "fred-" + k).sort());
  assert.ok(r.older.every(s => s.family === "rates"));
  assert.equal(r.losses.some(s => s.family === "rates"), false);
  assert.doesNotMatch(JSON.stringify(r.older), /https|source|sha256|metrics|summary|collectionErrors|provider/);
});

test("a transport outage and lagging H.15 preserve the original dates, scores and normal expiry", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(late.cutoff) });
  let calls = 0;
  const signals = await macro(async url => {
    if (url.includes("rel=H15")) { calls++; return new Response(oldBoard); }
    return new Response("", { status: 503 });
  }, undefined, undefined, previous.signals);
  assert.equal(calls, 1);
  const result = curves(retainLastKnown({ ...late, signals }, previous));
  for (const [i, s] of result.entries()) {
    const prior = curves(previous)[i];
    assert.notDeepEqual(prior.scores, curves(late)[i].scores);
    assert.deepEqual(s.source, prior.source);
    assert.deepEqual(s.scores, prior.scores);
    assert.deepEqual(s.series, prior.series);
    assert.ok(s.collectionNote);
    assert.equal(effectiveStatus(s, late.cutoff), "available");
    assert.equal(effectiveStatus(s, "2026-12-08T01:00:00.000Z"), "stale");
  }
});

async function board(csv: string, failure: Error) {
  const p = fedMarketProviders(async url => {
    if (url.startsWith("https://home.treasury.gov")) throw failure;
    return { text: csv, retrievedAt: late.cutoff, sha256: "a".repeat(64) };
  }, late.cutoff, previous.signals);
  return Promise.all(keys.map(key => p[key].read()));
}

test("a late backup with a different overlapping price or invalid primary cannot justify retention", async () => {
  const validation = (e: unknown) => e instanceof Error && !(e instanceof SourceTransportError);
  await assert.rejects(board(oldBoard, new Error("invalid primary")), validation);
  await assert.rejects(board(oldBoard.replace("4.92", "4.91"), new SourceTransportError("offline")), validation);
  await assert.rejects(board(oldBoard + "\n2026-11-23,4.92,5.29,ND", new SourceTransportError("offline")), SourceTransportError);
});

test("equal and newer complete Board vintages can still replace Treasury", async () => {
  for (const day of ["2026-11-23", "2026-11-24"]) {
    const readings = await board(oldBoard + "\n" + row(previous).replace("2026-11-23", day), new SourceTransportError("offline"));
    assert.ok(readings.every(s => s.series.at(-1)?.date === day && s.source?.url.includes("federalreserve.gov")));
  }
});

test("an older primary yield curve must use one current backup or fail the whole curve", async () => {
  const tenors = curves(previous);
  const xml = '<feed xmlns:d="http://schemas.microsoft.com/ado/2007/08/dataservices">' +
    tenors[0].series.slice(-24, -1).map(({ date }) => "<entry><m:properties><d:NEW_DATE>" + date + "T00:00:00</d:NEW_DATE>" +
      tenors.map((t, i) => {
        const tag = "d:BC_" + keys[i].slice(3) + "YEAR";
        return "<" + tag + ">" + t.series.find(p => p.date === date)!.value + "</" + tag + ">";
      }).join("") + "</m:properties></entry>").join("") + "</feed>";
  for (const board of ["current", "old", "missing"]) {
    let calls = 0;
    const sources = fedMarketProviders(async url => {
      calls++;
      const fed = url.includes("rel=H15");
      if (fed && board === "missing") throw new SourceTransportError("unreachable");
      const text = fed ? (board === "current" ? head + row(previous) : oldBoard) : xml;
      return { text, retrievedAt: late.cutoff, sha256: "c".repeat(64) };
    }, late.cutoff, previous.signals);
    const real = Promise.all(keys.map(k => sources[k].read()));
    if (board === "current") assert.ok((await real).every(r => r.source?.url.includes("federalreserve.gov")));
    else await assert.rejects(real, (e: unknown) => e instanceof Error && !(e instanceof SourceTransportError));
    assert.equal(calls, 2);
  }
});

test("a lagging backup cannot conceal an earlier discrepant point", async () => {
  const wrong = oldBoard.replace("\n2026-11-20", "\n2026-11-19,5.04,5.40,4.00\n2026-11-20");
  await assert.rejects(board(wrong, new SourceTransportError("offline")),
    (e: unknown) => e instanceof Error && !(e instanceof SourceTransportError));
});
