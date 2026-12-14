import test from "node:test";
import assert from "node:assert/strict";
import { collectSnapshot } from "../lib/consensus/collector.ts";
import { NYFED_SURVEY_INDEX } from "../lib/consensus/nyfed-desk-survey.ts";
import { ETF_FLOW_URL } from "../lib/consensus/etf-flows.ts";
import { collectSources } from "../lib/consensus/collection-pool.ts";

test("sources start when capacity becomes available and retain their declared signal order", async () => {
  const seen: number[] = [];
  const gate = Array.from({length: 12}, () => Promise.withResolvers<number>());
  const tasks = gate.map(({promise}, id) => () => { seen.push(id); return promise; });
  const result = collectSources(tasks);
  assert.deepEqual(seen, [0,1,2,3,4]);
  gate[2].resolve(2);
  await Promise.resolve();
  assert.deepEqual(seen, [0,1,2,3,4,5]);
  for (let i = 11; i >= 0; i--) gate[i].resolve(i);
  assert.deepEqual(await result, gate.map((_,i) => i));
  assert.deepEqual(seen, gate.map((_,i) => i));
  const typed: [number, undefined, string] = await collectSources([async () => 1, () => undefined, async () => "ok"]);
  assert.deepEqual(typed, [1, undefined, "ok"]);
  assert.deepEqual(await collectSources([]), []);
});

test("unexpected collector exceptions halt further starts and wait for all active receipts", async () => {
  let issued = 0, done = false;
  const gate = Promise.withResolvers<void>();
  const tasks = Array.from({length: 12}, (_,i) => async () => {
    issued++;
    if (i === 2) throw Error("Cannot store evidence");
    await gate.promise;
  });
  const collected = collectSources(tasks).finally(() => { done = true; });
  await new Promise<void>(r => setImmediate(r));
  assert.equal(done, false);
  gate.resolve();
  await assert.rejects(collected, /Cannot store evidence/);
  assert.equal(issued, 5);
});

test("the full collection retries a dropped survey download before the cutoff and treats the returned error as final", async () => {
  const calls:string[]=[];
  const source = await collectSnapshot(async url => {
    if (url === NYFED_SURVEY_INDEX) {
      calls.push("survey");
      if (calls.length === 1) throw new Error("Simulated dropped connection");
    }
    if (url === ETF_FLOW_URL) calls.push("funds");
    return new Response("Temporarily offline", {status:503});
  });
  assert.deepEqual(calls, ["survey","survey","funds"]);
  const survey=source.signals.find(s => s.id === "nyfed-desk-year-end-policy-expectations")!;
  assert.equal(survey.status, "unavailable");
  assert.equal(survey.failureKind, "transport");
  assert.ok(survey.source.retrievedAt <= source.cutoff);
  assert.equal(source.signals.filter(s=>s.id === survey.id).length, 1);
});
