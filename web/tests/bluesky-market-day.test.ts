import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runPrivateBluesky } from "../lib/bluesky-private.ts";
import { currentCommunity, MARKET_FEED_DAY, RANKED_FEED_DAY, RANKED_TONE_DAY, validateCommunity } from "../lib/community.ts";
import { collectMarketFeedDay, publicMarketFeedDay, collectRankedDay, publicRankedDay } from "../lib/consensus/bluesky-market-feeds.ts";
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

function ranked():Awaited<ReturnType<typeof collectRankedDay>>{
  const {feeds,...base}=sample();
  return {...base,method:RANKED_FEED_DAY,sampledRows:6800,confirmedOriginals:18,copiesRemoved:4,
    segments:Array.from({length:feeds},()=>({pages:18,rows:1700,limitReached:false}))};
}

test("discussion tone requires its own method, ten scored accounts, known counts and unchanged expiry", () => {
  const original = ranked();
  const readings = original.readings.map((row, i) => ({ ...row, tone: i ? null : { positive: 8, negative: 2 } }));
  const v2 = { ...original, method: RANKED_TONE_DAY, readings } as const;
  const current = publicRankedDay(v2);
  assert.deepEqual(current.readings[0].tone, { positive: 8, negative: 2 });
  assert.equal(current.readings[1].tone, null);
  assert.deepEqual(current.readings[0].distribution, original.readings[0].distribution);
  assert.equal(currentCommunity(current, Date.parse(current.expiresAt)), null);
  assert.throws(() => publicRankedDay({ ...v2, scope: "private-diagnostic" } as never));
  assert.throws(() => validateCommunity({ ...current, method: RANKED_FEED_DAY }));
  assert.throws(() => validateCommunity({ ...current, readings: original.readings }));
  for (const tone of [
    { positive: 0, negative: 9 }, { positive: 5, negative: 7 }, { positive: 11, negative: -1 },
    { positive: 5.5, negative: 4.5 }, { positive: "8", negative: 2 },
    { positive: 10, negative: 0, post: "fixture" }, undefined, {},
  ]) {
    assert.throws(() => validateCommunity({ ...current, readings: [{...readings[0], tone}, ...readings.slice(1)] }));
  }
  assert.throws(() => validateCommunity({ ...current, readings: [readings[0],
    {...readings[1], tone: {positive: 9, negative: 1}}, ...readings.slice(2)] }));
  assert.equal(publicRankedDay({ ...v2, readings: readings.map(row => ({ ...row, tone:null })) }).readings[0].tone, null);
});

test("only the fixed ranked collection can publish a larger sample with four valid page histories",()=>{
  const input=ranked();
  const result=publicRankedDay(input);
  assert.equal(result.receivedEvents,6800);
  assert.equal(currentCommunity(result,Date.parse(result.expiresAt)),null);
  assert.throws(()=>validateCommunity({...result,receivedEvents:10001}));
  assert.throws(()=>validateCommunity({...result,method:MARKET_FEED_DAY}));
  assert.throws(()=>validateCommunity({...result,method:"bluesky-market-feed-depth-v1"}));
  for(const patch of [
    {scope:"private-diagnostic"},{method:"bluesky-market-feed-depth-v1"},{sampledRows:6820},{copiesRemoved:3},
    {segments:input.segments.slice(0,3)},{confirmedOriginals:6801},{verifiedAt:input.endedAt},
    {verifiedAt:new Date(Date.parse(input.endedAt)+105001).toISOString()},
    {segments:input.segments.map(p=>({...p,limitReached:true}))},
    {segments:input.segments.map(p=>({...p,pages:26}))},{segments:input.segments.map(p=>({...p,pages:16}))},
    {rawContentSaved:true},{published:true},{bytes:50000001},{status:"insufficient_sample"},
  ])assert.throws(()=>publicRankedDay(Object.assign(ranked(),patch)));
  assert.doesNotMatch(JSON.stringify(result),/segments|pages|copiesRemoved|matchedRecords|verifiedAt|sourceDigest/);
});

test("ranked samples require separate collection, fresh proof and unchanged opt-outs at publication",async()=>{
  const root=await mkdtemp(join(tmpdir(),"ranked-feed-day-"));
  const dir=join(root,".consensus/bluesky-private");
  const candidate=join(dir,"ranked-day.json");
  const publication=join(root,"lib/community-current.json");
  const stage=()=>runPrivateBluesky(root,{kind:"publish-ranked-day"});
  const collect=()=>runPrivateBluesky(root,{kind:"ranked-day"},undefined,undefined,async()=>ranked());
  try{
    await runPrivateBluesky(root,{kind:"market-day"},undefined,async()=>sample());
    await assert.rejects(stage());
    await collect();
    assert.equal((await stat(candidate)).mode&0o777,0o600);
    await assert.rejects(access(publication));
    const proof=JSON.parse(await readFile(candidate,"utf8"));
    assert.equal(proof.sample.method,RANKED_FEED_DAY);
    proof.sample.segments.reverse();
    proof.sample.readings[0].distribution.upward++;
    proof.sample.readings[0].distribution.unclassified--;
    await writeFile(candidate,JSON.stringify(proof));
    await assert.rejects(stage(),{reason:"stream_schema"});
    await collect();
    await writeFile(join(dir,"exclusions.json"),JSON.stringify({actors:[privateIdentifier("did:web:example.invalid")],records:[]}),{mode:0o600});
    await assert.rejects(stage(),{reason:"stream_schema"});
    await collect();
    await stage();
    const current=JSON.parse(await readFile(publication,"utf8"));
    assert.equal(current.receivedEvents,6800);
    assert.equal(current.method,RANKED_FEED_DAY);
    await runPrivateBluesky(root,{kind:"exclude",identifier:"did:web:second.invalid"});
    assert.equal(JSON.parse(await readFile(publication,"utf8")),null);
    for(const name of ["candidate","market-day","ranked-day"])await assert.rejects(access(join(dir,name+".json")));
    await collect();
    await runPrivateBluesky(root,{kind:"ranked-day"},undefined,undefined,async()=>({...ranked(),status:"insufficient_sample"}));
    await assert.rejects(stage());
  }finally{await rm(root,{recursive:true,force:true});}
});
