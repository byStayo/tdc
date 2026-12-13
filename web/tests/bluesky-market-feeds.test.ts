import assert from "node:assert/strict";
import test from "node:test";
import { collectMarketFeedDepth, collectMarketFeedDiagnostic } from "../lib/consensus/bluesky-market-feeds.ts";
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

test("a diagnostic uses only confirmed, uncopied, latest originals for discussion tone", async t => {
  t.mock.timers.enable({ apis:["Date"], now });
  const rows = Array.from({length:15}, (_,i)=>view(i,60,"$SPY rally "+i));
  rows.push(view(20,60,"$SPY rally 0 https://fixture.invalid"));
  rows.push(view(5,35,"$SPY crash today"));
  rows.push(view(6,35,"$SPY chart update"));
  rows.push(view(8,35,"$SPY and $QQQ crash"));
  const { read } = fixture(rows, rows.filter(p=>p!==rows[1]));
  const r = await collectMarketFeedDepth({actors:[privateIdentifier(rows[2].author.did)],records:[]},read,pins,new Map());
  const checks = r.languageComparison;
  assert.equal(r.copiesRemoved,2);
  assert.equal(checks?.[0].check?.participants,12);
  assert.deepEqual(checks?.[0].check?.discussionTone,{positive:9,negative:2});
  assert.deepEqual(checks?.[1].check?.discussionTone,{positive:9,negative:1});
  assert.equal(checks?.[2].check,null);
  assert.doesNotMatch(JSON.stringify(checks),/fixture|did:|at:\/\/|rally|chart|crash|\$SPY|bafyre/);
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

test("depth follows only per-feed cursors, rechecks posts and drops cross-account copies and opt-outs before thresholding",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const entries=Array.from({length:16},(_,i)=>view(i,60,"$SPY bullish update "+i));
  entries[12]=view(12,60,"$SPY bullish update 4 https://fixture.invalid");
  const later=view(0,35,"$SPY bearish");
  const rows=[...entries,later];
  const plain=fixture(rows,rows.filter(r=>r!==entries[5]));
  let calls=0;
  const feed: typeof fetch = async (input,init)=>{
    const u=new URL(String(input));
    if (!u.pathname.endsWith("getFeed")) return plain.read(input,init);
    calls++;
    if (!u.searchParams.has("cursor")) return Response.json({feed:entries.slice(0,9).map(post=>({post})),cursor:"page?&next"});
    assert.equal(u.searchParams.get("cursor"),"page?&next");
    return Response.json({feed:[...entries.slice(8),later].map(post=>({post}))});
  };
  const result=await collectMarketFeedDepth({actors:[privateIdentifier(entries[3].author.did)],records:[]},feed,pins);
  assert.equal(calls,2);
  assert.equal(result.scope,"private-diagnostic");
  assert.equal(result.published,false);
  assert.equal(result.sampledRows,18);
  assert.equal(result.copiesRemoved,2);
  assert.deepEqual(result.languages?.[0]?.audit?.features,[{key:"stance",count:12}]);
  assert.ok(result.languages?.slice(1).every(r=>r.audit===null));
  assert.equal(result.marketSyntaxComparison?.upward,11);
  assert.equal(result.marketSyntaxComparison?.downward,1);
  assert.equal(result.confirmedOriginals,15);
  assert.equal(result.matchedRecords,13);
  assert.equal(result.readings.find(x=>x.instrument==="SPY")!.participants,12);
  assert.equal(result.readings.find(x=>x.instrument==="SPY")!.distribution?.downward,1);
  assert.doesNotMatch(JSON.stringify(result),/fixture|bearish|bullish|page\?|did:|bafyre/);
});

test("repeated or malformed pagination cannot produce a diagnostic and never alters the single-page method",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  for(const cursor of ["loop",{},null,"bad\nvalue","a".repeat(2049)]){
    const rows=[view(1)], original=fixture(rows);
    const read: typeof fetch = async (input,init)=>String(input).includes("feed.getFeed?")
      ? Response.json({feed:[{post:rows[0]}],cursor}) : original.read(input,init);
    await assert.rejects(collectMarketFeedDepth(optOuts,read,pins));
    assert.equal((await collectMarketFeedDiagnostic(optOuts,read,pins)).sampledRows,1);
  }
});

test("even an unending ranking stops at 25 pages per feed and counts a repeated post once",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const rows=[view(1)], original=fixture(rows);
  let calls=0;
  const read: typeof fetch = async (input,init)=>String(input).includes("feed.getFeed?")
    ? Response.json({feed:[{post:rows[0]}],cursor:String(++calls)}) : original.read(input,init);
  const r=await collectMarketFeedDepth(optOuts,read,pins);
  assert.equal(calls,25);
  assert.equal(r.matchedRecords,1);
  assert.equal(r.marketSyntaxComparison,null);
  assert.ok(r.languages?.every(row=>row.audit===null));
  assert.equal(r.status,"insufficient_sample");
  assert.ok(r.readings.every(r=>r.distribution===null));
});
