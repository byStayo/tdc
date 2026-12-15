import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { publicationValue } from "../lib/publication-value.ts";
import { issuedOutlook, readDisplayEdition } from "../lib/edition-display.ts";
import { asIssuedConsensus } from "../lib/consensus/as-issued.ts";
import { HORIZONS, INSTRUMENTS, type HistoryEntry, type Snapshot } from "../lib/consensus/types.ts";
import { dateLabel, localDateLabel } from "../lib/date-format.ts";

test("only successful immutable values are reused, independently per publication", () => {
  let calls = 0;
  const build = () => {
    if (++calls === 1) throw new Error("invalid ledger");
    return { calls };
  };
  const current = publicationValue(build, true);
  assert.throws(current, /invalid ledger/);
  assert.equal(current().calls, 2);
  assert.equal(current(), current());
  assert.equal(publicationValue(build, true)().calls, 3);
  const preview = publicationValue(build, false);
  assert.notEqual(preview(), preview());
});

test("concurrent readers can share one read and retry a failed one", async () => {
  let reads = 0;
  const load = publicationValue(async () => {
    if (++reads === 1) throw new Error("unavailable");
    return { reads };
  }, true);
  const first = load();
  assert.equal(first, load());
  await assert.rejects(first, /unavailable/);
  assert.deepEqual(await load(), { reads: 2 });
  assert.equal(await load(), await load());
  assert.equal(reads, 2);
});

test("date-only observations stay on their day and timestamp labels use Eastern time across DST", () => {
  assert.equal(localDateLabel("2026-03-08"), "Mar 8, 2026");
  assert.equal(localDateLabel("2026-03-08T04:59:00Z"), "Mar 7, 2026");
  assert.equal(localDateLabel("2026-03-09T04:00:00Z", true), "Mar 9");
  assert.equal(localDateLabel("2026-11-02T04:59:00Z"), "Nov 1, 2026");
  assert.equal(dateLabel("2026-11-02T04:59:00Z"), "Nov 2, 2026");
  assert.equal(localDateLabel("invalid"), "Date unavailable");
});

const entries: HistoryEntry[] = JSON.parse(readFileSync("public/consensus/index.json","utf8"));
function issue(entry: HistoryEntry): Snapshot {
  return JSON.parse(readFileSync(`public/consensus/${entry.id}.json`, "utf8"));
}

test("each verified archive view matches the recorded engine for every instrument and horizon", async () => {
  for (const entry of entries) {
    const raw = issue(entry);
    const before = JSON.stringify(raw);
    const display = await readDisplayEdition(entry, async () => Response.json(raw));
    assert.equal(JSON.stringify(raw), before);
    if (raw.consensus) assert.deepEqual(display.consensus, raw.consensus);
    for (const fund of INSTRUMENTS) for (const horizon of HORIZONS) {
      assert.deepEqual(issuedOutlook(display, fund, horizon), asIssuedConsensus(raw, fund, horizon),
        `${entry.id} ${fund} ${horizon}`);
    }
  }
});

test("a damaged edition or ambiguous view fails closed", async () => {
  const entry = entries[0];
  const raw = issue(entry);
  await assert.rejects(readDisplayEdition(entry, async () => Response.json({ ...raw, engineVersion: "other" })), /integrity/);
  const one = asIssuedConsensus(raw, "SPY", "daily");
  assert.throws(() => issuedOutlook({}, "SPY", "daily"), /Missing/);
  assert.throws(() => issuedOutlook({ consensus: [one, one] }, "SPY", "daily"), /duplicate/);
});
