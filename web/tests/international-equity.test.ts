import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {collectInternationalFunds, loadInternationalFunds, verifyInternationalOriginals} from "../lib/consensus/international-equity-source.ts";
import {internationalSignal, INTERNATIONAL_FUNDS, replaceInternationalFunds, validateInternationalFunds} from "../lib/consensus/international-equity.ts";
import {missingSignals} from "../lib/consensus/registry.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";
import {INSTRUMENTS, type Snapshot} from "../lib/consensus/types.ts";

const at = "2026-11-30T16:00:00.000Z", day = "2026-11-27";
const ids = [12378, 12155, 12284, 12375, 3922];
const hash = "b".repeat(64), changes = [1, -1, 0, 0.3, -0.5];

async function setup(t: TestContext) {
  t.mock.timers.enable({apis:["Date"], now: Date.parse(at)});
  const root = await mkdtemp(join(tmpdir(), "tdc-international-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  return {root, file: join(root, ".consensus/private-market-history/international-equities-v1", day + ".json")};
}

const bar = (i: number, session: string) => ({
  symbol: INTERNATIONAL_FUNDS[i], symbol_id: ids[i], timestamp: session + "T05:00:00Z",
  open: 100, high: 105, low: 95, volume: 4500, vwap: 100, is_gap: false, gap_fill_method: 0, trade_count: 55,
  close: session !== day ? 104 : [101,99,99.98,100.32,99.5][i],
});
type Mutation = (rows: ReturnType<typeof bar>[], h: Record<string, string>) => void;
function sample(change?: Mutation, requested: string[] = []): typeof fetch {
  return async (input, init) => {
    const symbol = String(input).split("/").at(-2)!;
    const i = INTERNATIONAL_FUNDS.findIndex(s => s === symbol);
    assert.ok(i >= 0);
    requested.push(symbol);
    assert.equal(String(input), "https://getmarkethistory.com/api/v1/bars/stocks/us/" + symbol + "/1d?hours=regular&adjust=raw");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    const rows = ["2026-11-25",day,"2026-11-30"].map(date => bar(i,date));
    const headers: Record<string, string> = {
      "content-type": "application/x-ndjson", date: new Date(at).toUTCString(), "x-session": "exchange America/New_York 00:00",
      "x-hours": "regular", "x-data-through": "2026-11-30T15:59:00Z", "x-feed": "consolidated",
      "x-format": "jsonl", "x-row-count": "3", "x-preview-limit": "100",
    };
    if (symbol === "VPL") change?.(rows, headers);
    return new Response(rows.map(r => JSON.stringify(r)).join("\n"), {headers});
  };
}

test("one prior U.S. window, regional breadth excludes broad fund and current session, private price controls", async t => {
  const {root, file} = await setup(t);
  const requested: string[] = [];
  const s = await collectInternationalFunds(root, sample(undefined, requested));
  assert.deepEqual(requested, INTERNATIONAL_FUNDS);
  assert.deepEqual(s.metrics.map(m => m.value), changes);
  assert.deepEqual(s.series, [{date:day, value:1}]);
  assert.equal(s.source.observedAt, day + "T18:00:00.000Z");
  assert.equal(s.source.retrievedAt, at);
  assert.match(s.summary, /1 rose, 2 fell and 1 ended flat/);
  assert.equal(s.family, "international");
  assert.deepEqual(s.instruments, INSTRUMENTS);
  assert.deepEqual(s.directionalInstruments, []);
  assert.deepEqual(Object.values(s.scores), [null,null,null]);
  assert.deepEqual(RANGE_FUNDS, ["SPY","QQQ","IWM","DIA","TLT"]);
  assert.doesNotMatch(JSON.stringify(s), /trade_count|4500|99\.98|99\.5|100\.32|symbol_id|api\/v1/);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await collectInternationalFunds(root, async () => {throw Error("duplicate request");}), s);
  await verifyInternationalOriginals(root,[s],at);
  await assert.rejects(verifyInternationalOriginals(root,[{...s,source:{...s.source,sha256:hash}}],at));
  await assert.rejects(loadInternationalFunds(root, "2026-11-30T15:59:59.999Z"));
  await assert.rejects(loadInternationalFunds(root, "2026-12-01T13:00:00.000Z"));
  const raw = JSON.parse(await readFile(file, "utf8"));
  raw.packet.deliveries[2].text += "\n";
  await writeFile(file, JSON.stringify(raw));
  await assert.rejects(collectInternationalFunds(root,sample()), /differs/);
});

test("rejected sources stop at first bad response and never write a partial observation", async t => {
  const {root, file} = await setup(t);
  const cases: Mutation[] = [
    rows => {rows[1].symbol = "EWC";}, rows => {rows[1].symbol_id++;},
    rows => {rows[1].is_gap = true;}, rows => {rows[1].vwap = 200;},
    rows => {rows[1].timestamp = "2026-11-27T04:00:00Z";},
    (rows,h) => { rows.splice(1,1); h["x-row-count"] = "2"; },
    (_rows,h) => {h["x-adjustment"] = "split";}, (_rows,h) => {h["x-hours"] = "extended";},
    (_rows,h) => {h["x-bars-charged"] = "1";}, (_rows,h) => {h["x-feed"] = "iex";},
    (_rows,h) => {h["x-data-through"] = day + "T17:59:59Z";},
  ];
  for (const change of cases) {
    const calls: string[] = [];
    await assert.rejects(collectInternationalFunds(root,sample(change, calls)));
    assert.deepEqual(calls, INTERNATIONAL_FUNDS.slice(0,3));
  }
  await assert.rejects(collectInternationalFunds(root,sample((rows,h) => {
    rows.shift(); h["x-row-count"] = "2";
  })), /windows do not match/);
  await assert.rejects(stat(file), {code: "ENOENT"});
});

test("a scoped refresh never doubles the international slot or preserves an obsolete window", () => {
  const signals = missingSignals(at);
  const snapshot = {cutoff: at, signals, collectionErrors:["unrelated", "global-equities: missing"], sourcesAttempted: 4} as Snapshot;
  const s = internationalSignal(day, changes, at, hash);
  const updated = replaceInternationalFunds(snapshot, s);
  assert.equal(updated.signals.length, signals.length);
  assert.deepEqual(updated.collectionErrors, ["unrelated"]);
  assert.ok(updated.signals.includes(s));
  assert.equal(updated.sourcesAttempted, 5);
  assert.deepEqual(replaceInternationalFunds(updated, s).signals, updated.signals);
  const back = replaceInternationalFunds(updated, null);
  assert.deepEqual(back.signals, signals);
  assert.equal(back.collectionErrors.length, 2);
  assert.throws(() => validateInternationalFunds([...signals, s], at));
  assert.throws(() => validateInternationalFunds([s, s], at));
  assert.throws(() => validateInternationalFunds([s], "2026-12-01T14:00:00.000Z"));
  assert.throws(() => validateInternationalFunds([s], "2026-11-30T15:59:59.999Z"));
  assert.throws(() => validateInternationalFunds([{...s, scores:{...s.scores,daily:1}}], at));
  assert.throws(() => validateInternationalFunds([{...s, summary:"edited"}], at));
  assert.throws(() => validateInternationalFunds([{...s, metrics: s.metrics.slice().reverse()}], at));
  assert.throws(() => internationalSignal(day, [1,2,3,4], at, hash));
  assert.throws(() => internationalSignal(day, [1,2,3,4,0.04], at, hash));
  assert.throws(() => internationalSignal(day, [1,2,3,4,NaN], at, hash));
});
