import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareArchiveControls } from "../lib/consensus/private-archive-controls.ts";
import { ComparisonUnavailable } from "../lib/consensus/market-history-price-controls.ts";
import { ETF_SYMBOLS } from "../lib/consensus/marketparquet.ts";
import type { MarketParquetIssuerCash } from "../lib/consensus/marketparquet-market-history.ts";

const first = { symbol: "TLT" as const, day: "2026-12-14", editions: 9 };
const second = { ...first, day: "2026-11-25", editions: 4 };
const third = { ...first, day: "2026-11-24", editions: 10 };
const queue = { asOf: "2026-12-15T13:00:00.000Z", registeredAt: "2026-11-24T07:50:21.524Z", jobs: [third, second, first] };
type Reader = NonNullable<Parameters<typeof prepareArchiveControls>[3]>;
const cash = async () => Object.fromEntries(ETF_SYMBOLS.map(fund =>
  [fund, [{ session: "2026-12-01", amount: 0.28 }]])) as MarketParquetIssuerCash;
const correct: Reader = async (_, symbol, [session]) => ({
  proof: { symbol, raw: "raw-original", splits: "split-original", actions: "action-original" },
  prices: [{ session, open: 81.51, close: 82.45 }],
});
function missing(): never { throw new ComparisonUnavailable("Missing saved TLT hourly control through missing day"); }

test("independent replay is offline, never exports originals and weights verified targets once", async () => {
  const actual = await prepareArchiveControls(".", queue, false, async (...args) => {
    const [, , [day], rows, offline, options] = args;
    assert.ok(offline);
    assert.equal(options.asOf, queue.asOf);
    assert.equal(rows.length, 1);
    await assert.rejects(options.fetcher!("https://invalid.invalid"), /No network/);
    if (day === first.day) missing();
    return correct(...args);
  }, cash);
  assert.deepEqual(actual.jobs.map(j => j.state), ["missing", "verified", "verified"]);
  assert.equal(actual.through, first.day);
  assert.equal(actual.coveredTargets, 14);
  assert.equal(actual.verified, 2);
  assert.doesNotMatch(JSON.stringify(actual), /original|81\.51|82\.45|0\.28|approved|ledger|proof/);
});

test("capture skips stale catalogues and counts a result only if its subsequent local replay succeeds", async () => {
  const attempts: string[] = [], cached = new Set<string>();
  const actual = await prepareArchiveControls(".", queue, true, async (...args) => {
    const [, , [day], , offline, { asOf }] = args;
    if (offline && !cached.has(day)) missing();
    if (!offline) {
      assert.equal(asOf, undefined);
      attempts.push(day);
      if (day === first.day) throw new ComparisonUnavailable("TLT Market History catalogue has not delivered a close");
      if (day === third.day) cached.add(day);
    }
    return correct(...args);
  }, cash);
  assert.deepEqual(attempts, [first.day, second.day, third.day]);
  assert.deepEqual(actual.jobs.map(j => j.state), ["catalogue", "missing", "verified"]);
  assert.equal(actual.coveredTargets, 10);
});

test("no fetch for malformed receipts, unverified issuer history or previously verified controls", async () => {
  let attempts = 0;
  const reader: Reader = async (...args) => {
    if (!args[4]) attempts++;
    if (args[2][0] === first.day) throw Error("Mismatched private basis");
    if (args[2][0] === second.day) return correct(args[0], "DIA", args[2], args[3], args[4], args[5]);
    return correct(...args);
  };
  const actual = await prepareArchiveControls(".", queue, true, reader, cash);
  assert.deepEqual(actual.jobs.map(j => j.state), ["review", "review", "verified"]);
  const held = await prepareArchiveControls(".", queue, true, reader, async () => { throw Error("No issuer"); });
  assert.ok(held.jobs.every(j => j.state === "issuer"));
  assert.equal(attempts, 0);
});

test("bound missing jobs by fund, including missing actions, regardless of prices", async () => {
  let attempts = 0;
  const actual = await prepareArchiveControls(".", { ...queue, jobs: [...queue.jobs, { ...first, symbol: "SPY" }] }, true,
    async (...args) => {
      if (args[4]) throw Error("Missing verified corporate-action original for TLT");
      attempts++;
      throw Error("Unclear delivery");
    }, cash);
  assert.equal(attempts, 3);
  assert.equal(actual.jobs.at(-1)!.state, "deferred");
  assert.equal(actual.verified, 0);
});

test("short, unregistered, repeated and still-open sessions never reach a collector", async () => {
  for (const jobs of [[{ ...first, day: "2026-11-27" }], [{ ...first, day: "2026-11-23" }], [first, first],
    [{ ...first, day: "2026-12-15" }], [{ ...first, editions: 0 }]]) {
    await assert.rejects(prepareArchiveControls(".", { ...queue, jobs }, true, correct, cash), /Invalid registered/);
  }
});
