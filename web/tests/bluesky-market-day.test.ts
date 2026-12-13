import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runPrivateBluesky } from "../lib/bluesky-private.ts";
import { currentCommunity, MARKET_FEED_DAY, validateCommunity } from "../lib/community.ts";
import { collectMarketFeedDay, publicMarketFeedDay } from "../lib/consensus/bluesky-market-feeds.ts";
import { privateIdentifier } from "../lib/consensus/bluesky.ts";
import { INSTRUMENTS } from "../lib/consensus/types.ts";

function sample(): Awaited<ReturnType<typeof collectMarketFeedDay>> {
  const end = Date.now() - 20_000;
  return { method: MARKET_FEED_DAY, scope: "current-only", published: false, rawContentSaved: false, status: "sampled",
    minimumParticipants: 10, startedAt: new Date(end - 86_400_000).toISOString(), endedAt: new Date(end).toISOString(),
    verifiedAt: new Date(end + 16_000).toISOString(), expiresAt: new Date(end + 86_400_000).toISOString(),
    feeds: 4, sampledRows: 220, matchedRecords: 14, bytes: 125_000, sourceDigest: "a".repeat(64),
    readings: INSTRUMENTS.map((instrument, i) => ({ instrument, participants: i ? 2 : 11,
      distribution: i ? null : { upward: 1, downward: 2, mixed: 0, unclassified: 8 } })) };
}

test("AppView needs all four sources, 24 hours, confirmed participants and timely recheck, independent of Jetstream", () => {
  const input = sample(), approved = publicMarketFeedDay(input);
  assert.equal(approved.method, MARKET_FEED_DAY);
  assert.equal(approved.receivedEvents, 220);
  assert.equal(currentCommunity(approved, Date.parse(approved.expiresAt)), null);
  assert.equal(currentCommunity(approved, Date.parse(approved.startedAt)), null);
  assert.throws(() => validateCommunity({ ...approved, method: "bluesky-market-stance-v2" }));
  for (const change of [{ method: "bluesky-appview-market-feeds-v1" }, { feeds: 3 }, { sampledRows: 401 }, { matchedRecords: 9 },
    { verifiedAt: input.endedAt }, { startedAt: new Date(Date.parse(input.endedAt) - 840_000).toISOString() },
    { status: "insufficient_sample" }, { bytes: 50_000_001 }, { rawContentSaved: true }]) {
    assert.throws(() => publicMarketFeedDay(Object.assign(sample(), change)));
  }
  assert.throws(() => validateCommunity({ ...approved, actor: "private" }));
  assert.throws(() => validateCommunity({ ...approved, readings: approved.readings.map(row => ({ ...row, participants: 9 })) }));
  assert.throws(() => validateCommunity({ ...approved, readings: approved.readings.map(row => ({ ...row, distribution: approved.readings[0].distribution })) }));
});

test("market-day uses private opt-outs and lock, never replaces Jetstream and withdraws both candidates on reports", async () => {
  const root = await mkdtemp(join(tmpdir(), "market-feed-day-"));
  const dir = join(root, ".consensus/bluesky-private"), path = join(dir, "market-day.json");
  const current = join(root, "lib/community-current.json"), actor = "did:web:example.invalid";
  try {
    await runPrivateBluesky(root, { kind: "exclude", identifier: actor });
    await runPrivateBluesky(root, { kind: "market-day" }, undefined, async exclusions => {
      assert.deepEqual(exclusions.actors, [privateIdentifier(actor)]);
      await assert.rejects(runPrivateBluesky(root, { kind: "invalidate" }), { reason: "lock_busy" });
      return sample();
    });
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    await assert.rejects(access(current));
    await assert.rejects(access(join(dir, "candidate.json")));
    const approved = JSON.parse(await readFile(path, "utf8"));
    assert.doesNotMatch(JSON.stringify(approved), /did:|at:\/\/|matchedRecords|rawContent|verifiedAt/);
    await runPrivateBluesky(root, { kind: "publish-market-day" });
    assert.deepEqual(JSON.parse(await readFile(current, "utf8")), approved);
    await runPrivateBluesky(root, { kind: "exclude", identifier: actor });
    assert.equal(JSON.parse(await readFile(current, "utf8")), null);
    await assert.rejects(access(path));
    await runPrivateBluesky(root, { kind: "market-day" }, undefined, async () => ({ ...sample(), status: "insufficient_sample" }));
    await assert.rejects(runPrivateBluesky(root, { kind: "publish-market-day" }));
  } finally { await rm(root, { recursive: true, force: true }); }
});
