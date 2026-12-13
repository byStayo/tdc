import assert from "node:assert/strict";
import test from "node:test";
import { collectMarketFeedDiagnostic } from "../lib/consensus/bluesky-market-feeds.ts";
import { privateIdentifier } from "../lib/consensus/bluesky.ts";

const now = Date.parse("2026-12-12T22:00:00.000Z");
const optOuts = { actors: [], records: [] };
const at = (seconds: number) => new Date(now - seconds * 1000).toISOString();
const generator = "at://did:web:fixture.invalid/app.bsky.feed.generator/abc";
const pins = { stocks: [privateIdentifier(generator)] };
function view(index: number, age = 60, text = "$SPY bullish") {
  const did = "did:web:fixture" + index + ".invalid";
  return { uri: "at://" + did + "/app.bsky.feed.post/" + age, author: { did }, cid: "bafyre" + "a".repeat(53),
    indexedAt: at(age), record: { $type: "app.bsky.feed.post", text, langs: ["en"], createdAt: at(age) } };
}
function fixture(rows: ReturnType<typeof view>[], current = rows) {
  const batches: number[] = [];
  const read: typeof fetch = async (url, init) => {
    const u = new URL(String(url));
    assert.equal(u.origin, "https://public.api.bsky.app");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    if (u.pathname.endsWith("getPopularFeedGenerators")) return Response.json({ feeds: [{ uri: generator }] });
    if (u.pathname.endsWith("getFeed")) {
      assert.equal(u.searchParams.get("feed"), generator);
      return Response.json({ feed: rows.map(post => ({ post })) });
    }
    assert.ok(u.pathname.endsWith("getPosts"));
    const uris = u.searchParams.getAll("uris");
    batches.push(uris.length);
    return Response.json({ posts: current.filter(post => uris.includes(post.uri)) });
  };
  return { read, batches };
}

test("market feeds confirm every post, deduplicate per fund and keep identities and content out of diagnostics", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const posts = Array.from({ length: 25 }, (_, i) => view(i));
  posts.push(view(0, 35, "$SPY bearish"), view(5, 45, "$TLT bullish"));
  const { read, batches } = fixture(posts);
  const sample = await collectMarketFeedDiagnostic(optOuts, read, pins);
  assert.deepEqual(batches, [25, 2]);
  assert.equal(sample.status, "sampled");
  assert.equal(sample.startedAt, at(855));
  assert.equal(sample.endedAt, at(15));
  assert.equal(sample.expiresAt, at(15 - 86400));
  assert.equal(sample.published, false);
  assert.equal(sample.rawContentSaved, false);
  assert.equal(sample.readings[0].participants, 25);
  assert.deepEqual(sample.readings.find(r => r.instrument === "SPY")?.distribution,
    { upward: 24, downward: 1, unclassified: 0, mixed: 0 });
  assert.equal(sample.readings.find(r => r.instrument === "TLT")?.distribution, null);
  assert.doesNotMatch(JSON.stringify(sample), /fixture|did:|at:\/\/|bullish|bearish|bafyre|\$SPY/);
});

test("removed, edited, late, old, excluded, blocked and labelled posts cannot clear the ten-account minimum", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const posts = Array.from({ length: 15 }, (_, i) => view(i));
  posts.push(view(15, 15), view(16, 856), view(17, 60, "no market match"));
  const current = posts.slice(1);
  current[0] = { ...current[0], cid: "bafyre" + "b".repeat(53) };
  current[1] = { ...current[1], author: Object.assign({}, current[1].author, { viewer: { blockedBy: true } }) };
  current[2] = Object.assign({}, current[2], { labels: [{ val: "restricted" }] });
  const { read, batches } = fixture(posts, current);
  const result = await collectMarketFeedDiagnostic({ actors: [privateIdentifier(posts[4].author.did)],
    records: [privateIdentifier(posts[5].uri)] }, read, pins);
  assert.deepEqual(batches, [13]);
  assert.equal(result.matchedRecords, 9);
  assert.equal(result.status, "insufficient_sample");
  assert.ok(result.readings.every(row => row.distribution === null));
});

test("a substituted generator or an incomplete HTTP delivery yields no diagnostic", async () => {
  await assert.rejects(collectMarketFeedDiagnostic(optOuts, fixture([]).read, { stocks: ["bad-pin"] }), { reason: "stream_schema" });
  await assert.rejects(collectMarketFeedDiagnostic(optOuts, async () => new Response(null, { status: 503 }), pins),
    { reason: "provider_rejected" });
});
