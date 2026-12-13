import {permissionReply,publicPostLink,publicPostPair,REVIEW_FUNDS} from "../lib/bluesky-permission.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { collectBlueskyConsent } from "../lib/consensus/bluesky-consent.ts";
import { privateIdentifier } from "../lib/consensus/bluesky.ts";
import { socialAnnotationTemplate } from "../lib/consensus/social-annotation-source.ts";
import { evaluateSocialCorpus } from "../scripts/validate-social-private.ts";

const capturedAt = "2026-11-24T17:00:00.000Z";
const reviewAt = "2026-11-24T18:00:00.000Z";
const expiresAt = "2026-11-24T19:00:00.000Z";
const fixtureDid = "did:plc:" + "a".repeat(24);
const originalUri = `at://${fixtureDid}/app.bsky.feed.post/3fixtureposta`;
const consentUri = `at://${fixtureDid}/app.bsky.feed.post/3fixturepostb`;
const originalCid = "bafyre" + "a".repeat(53);
const consentCid = "bafyre" + "b".repeat(53);
const grant = "For the original SPY post I am replying to, I permit The Daily Consensus to collect and show it to independent reviewers for private blind annotation and evaluation, with local storage until 2026-11-24T19:00:00Z and retention of private anonymized evaluation totals.";

function fixture() {
  const input = { schemaVersion: 1, from: "2026-11-24T15:00:00.000Z", through: "2026-11-24T16:00:00.000Z",
    entries: [{ instrument: "SPY", postUri: originalUri, consentUri }] };
  const original = { uri: originalUri, cid: originalCid, indexedAt: "2026-11-24T15:55:10.000Z",
    author: { did: fixtureDid }, record: { $type: "app.bsky.feed.post", text: "$SPY will rise. Synthetic fixture.",
      createdAt: "2026-11-24T15:55:00.000Z", langs: ["en"], reply: undefined as unknown } };
  const consent = { uri: consentUri, cid: consentCid, indexedAt: "2026-11-24T16:05:10.000Z",
    author: { did: fixtureDid }, record: { $type: "app.bsky.feed.post", text: grant, langs: ["en"],
      createdAt: "2026-11-24T16:05:00.000Z", reply: { root: { uri: originalUri, cid: originalCid },
        parent: { uri: originalUri, cid: originalCid } } } };
  return { input, original, consent };
}

function service(posts: unknown[], requests: URL[] = []): typeof fetch {
  return async (endpoint, init) => {
    const url = new URL(String(endpoint));
    requests.push(url);
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.cache, "no-store");
    return new Response(JSON.stringify({ posts }));
  };
}

const excluded = async () => ({ actors: [], records: [] });

test("synthetic same-DID strong reply feeds the existing blind selection and deterministic recheck", async () => {
  const { input, original, consent } = fixture();
  const requests: URL[] = [];
  const saved = await collectBlueskyConsent(input, { clock: () => capturedAt, exclusions: excluded,
    fetcher: service([consent, original], requests) });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].origin + requests[0].pathname, "https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts");
  assert.deepEqual(new Set(requests[0].searchParams.getAll("uris")), new Set([originalUri, consentUri]));
  assert.equal(saved.approvedPosts, 1);
  assert.equal(saved.native.expiresAt, expiresAt);
  assert.match(saved.consentDigest, /^[a-f0-9]{64}$/);
  const packet = socialAnnotationTemplate(saved.native, capturedAt);
  assert.equal(packet.items.length, 1);
  assert.deepEqual(packet.items.map(x => [x.platform, x.instrument, x.expected]), [["bluesky", "SPY", null]]);
  const fields = JSON.stringify(packet);
  for (const value of [fixtureDid, originalUri, consentUri, originalCid, grant]) assert.equal(fields.includes(value), false);
  const replay = await collectBlueskyConsent(input, { clock: () => reviewAt, collectedAt: capturedAt,
    exclusions: excluded, fetcher: service([original, consent]) });
  assert.equal(replay.consentDigest, saved.consentDigest);
  assert.equal(evaluateSocialCorpus(packet, reviewAt, replay.native).suppressedGroups, 1);
  consent.cid = "bafyre" + "c".repeat(53);
  const edited = await collectBlueskyConsent(input, { clock: () => reviewAt, collectedAt: capturedAt,
    exclusions: excluded, fetcher: service([original, consent]) });
  assert.notEqual(edited.consentDigest, saved.consentDigest);
});

test("synthetic refusals, omissions and mismatched source still yield no grant", async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.consent.author.did = "did:plc:" + "b".repeat(24); },
    (f: ReturnType<typeof fixture>) => { f.consent.record.reply.parent.cid = "bafyre" + "c".repeat(53); },
    (f: ReturnType<typeof fixture>) => { f.consent.record.reply.root.uri = consentUri; },
    (f: ReturnType<typeof fixture>) => { f.original.cid = "bafyre" + "c".repeat(53); },
    (f: ReturnType<typeof fixture>) => { f.original.record.reply = f.consent.record.reply; },
    (f: ReturnType<typeof fixture>) => { f.consent.record.text = "I withdraw permission."; },
    (f: ReturnType<typeof fixture>) => { f.consent.record.text += " I also permit public model use."; },
    (f: ReturnType<typeof fixture>) => { f.consent.record.text = grant.replace("19:00", "16:06"); },
    (f: ReturnType<typeof fixture>) => { f.consent.record.text = grant.replace("2026-11-24", "2026-11-26"); },
    (f: ReturnType<typeof fixture>) => { f.consent.indexedAt = "2026-11-24T17:30:00.000Z"; },
    (f: ReturnType<typeof fixture>) => { f.original.record.createdAt = "2026-11-24T14:55:00.000Z"; },
    (f: ReturnType<typeof fixture>) => { f.original.record.text = "$QQQ will rise. Synthetic fixture."; },
    (f: ReturnType<typeof fixture>) => { Object.assign(f.consent.author, { labels: [{ val: "!no-unauthenticated" }] }); },
  ]) {
    const f = fixture(); mutate(f);
    await assert.rejects(collectBlueskyConsent(f.input, { clock: () => reviewAt, collectedAt: capturedAt,
      exclusions: excluded, fetcher: service([f.original, f.consent]) }));
  }
  const { input, original, consent } = fixture();
  for (const posts of [[original], [consent], [original, original, consent]]) {
    await assert.rejects(collectBlueskyConsent(input, { clock: () => reviewAt, collectedAt: capturedAt,
      exclusions: excluded, fetcher: service(posts) }));
  }
});

test("empty, mismatched and excluded manifests refuse before the public API, and late exclusion blocks storage", async () => {
  const { input, original, consent } = fixture();
  const requests: URL[] = [];
  const fetcher = service([original, consent], requests);
  const block = async () => ({ actors: [], records: [privateIdentifier(consentUri)] });
  for (const bad of [{ ...input, entries: [] }, { ...input, entries: [input.entries[0], input.entries[0]] },
    { ...input, from: "2026-11-22T15:00:00.000Z" },
    { ...input, entries: [{ ...input.entries[0], consentUri: "https://example.com/post" }] }]) {
    await assert.rejects(collectBlueskyConsent(bad, { clock: () => capturedAt, exclusions: excluded, fetcher }));
  }
  await assert.rejects(collectBlueskyConsent(input, { clock: () => capturedAt, exclusions: block, fetcher }));
  await assert.rejects(collectBlueskyConsent(input, { clock: () => capturedAt, exclusions: excluded, fetcher,
    expectedManifestDigest: "0".repeat(64) }), /manifest differs/);
  assert.equal(requests.length, 0);
  let checks = 0;
  await assert.rejects(collectBlueskyConsent(input, { clock: () => capturedAt, fetcher,
    exclusions: async () => ++checks === 1 ? excluded() : block() }));
  assert.equal(requests.length, 1);
});

test("the CLI gates the consent source and removes a superseded cleartext fixture packet", async (t) => {
  const { mkdtemp, lstat, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const directory = await mkdtemp(join(tmpdir(), "daily-consensus-social-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const packetPath = join(directory, "packet.json");
  const script = fileURLToPath(new URL("../scripts/validate-social-private.ts", import.meta.url));
  const run = (args: string[], input?: unknown) => spawnSync(process.execPath,
    ["--experimental-strip-types", script, ...args], { input: input === undefined ? undefined : JSON.stringify(input), encoding: "utf8" });
  const { original } = fixture();
  const relative = (seconds: number) => new Date(Date.now() + seconds * 1_000).toISOString();
  const from = relative(-600), through = relative(-240), collectedAt = relative(-120);
  original.record.createdAt = relative(-500);
  const manual = run(["--prepare", packetPath], { source: "bluesky-consent-appview", schemaVersion: 1, from,
    through, collectedAt, expiresAt: relative(1_200), batches: [{ instrument: "SPY", page: { posts: [original] } }] });
  assert.equal(manual.status, 1);
  assert.equal(manual.stdout, "");
  await assert.rejects(lstat(packetPath), { code: "ENOENT" });
  await writeFile(packetPath, JSON.stringify({ schemaVersion: 2, source: "bluesky-consent-appview", from, through,
    collectedAt, expiresAt: relative(1_200), consentDigest: "a".repeat(64), consentManifestDigest: "b".repeat(64),
    items: [{ text: "Synthetic fixture; this is not permission." }], }), { flag: "wx", mode: 0o600 });
  const superseded = run(["--bluesky-consent", packetPath]);
  assert.equal(superseded.status, 1);
  assert.equal(superseded.stdout, "");
  assert.equal(superseded.stderr.includes(fixtureDid), false);
  await assert.rejects(lstat(packetPath), { code: "ENOENT" });
});

test("consent CLI keeps only blind labels, replays synthetic native text, and purges withdrawn or expired receipts", async (t) => {
  const { mkdtemp, lstat, readFile, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const directory = await mkdtemp(join(tmpdir(), "daily-consensus-social-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "labels.json");
  const script = fileURLToPath(new URL("../scripts/validate-social-private.ts", import.meta.url));
  const localClock = (seconds: number) => new Date(Date.now() + seconds * 1_000).toISOString();
  const examples = [..."abcdefghij"].map((letter, index) => {
    const { original, consent } = fixture();
    const did = "did:plc:" + letter.repeat(24);
    original.author.did = consent.author.did = did;
    original.uri = original.uri.replace(fixtureDid, did);
    consent.uri = consent.uri.replace(fixtureDid, did);
    consent.record.reply.root.uri = consent.record.reply.parent.uri = original.uri;
    original.record.text += ` Distinct review ${index}.`;
    original.record.createdAt = localClock(-480);
    original.indexedAt = localClock(-470);
    consent.record.createdAt = localClock(-120);
    consent.indexedAt = localClock(-110);
    consent.record.text = grant.replace("2026-11-24T19:00:00Z", localClock(600).replace(/\.\d{3}Z$/, "Z"));
    return { original, consent };
  });
  const input = { schemaVersion: 1, from: localClock(-600), through: localClock(-240),
    entries: examples.map(({ original, consent }) => ({ instrument: "SPY", postUri: original.uri, consentUri: consent.uri })) };
  const posts = examples.flatMap(({ original, consent }) => [original, consent]);
  const call = (args: string[], fixturePosts: unknown[] = posts) => {
    const body = JSON.stringify({ posts: fixturePosts });
    const mock = `data:text/javascript,${encodeURIComponent(`globalThis.fetch = async () => new Response(${JSON.stringify(body)});`)}`;
    return spawnSync(process.execPath, ["--experimental-strip-types", "--import", mock, script, "--bluesky-consent", ...args],
      // This covers Node cold start as well as fixture replay. Production
      // request limits, grant times and the deletion checks are independent.
      { input: JSON.stringify(input), encoding: "utf8", timeout: 30_000 });
  };
  const prepare = () => {
    const run = call(["--prepare", path]);
    assert.equal(run.status, 0, run.stderr);
  };
  prepare();
  const saved = await readFile(path, "utf8");
  const packet = JSON.parse(saved);
  assert.equal((await lstat(path)).mode & 0o777, 0o600);
  assert.equal(packet.schemaVersion, 3);
  for (const row of packet.items) assert.deepEqual(row, { ref: row.ref, expected: null });
  for (const { original, consent } of examples) {
    for (const raw of [original.record.text, consent.record.text, original.author.did, original.uri, consent.uri, original.cid, consent.cid])
      assert.equal(saved.includes(raw), false);
  }
  packet.items.forEach((row: { expected: string }) => { row.expected = "upward"; });
  await writeFile(path, JSON.stringify(packet));
  const pipedReview = call(["--review", path]);
  assert.equal(pipedReview.status, 1);
  assert.equal(pipedReview.stdout, "");
  const replay = call([path]);
  assert.equal(replay.status, 0, replay.stderr);
  const score = JSON.parse(replay.stdout);
  assert.equal(score.results[0].rows, 10);
  assert.equal(score.results[0].directionalPrecision, 1);
  const labelWithText = structuredClone(packet);
  labelWithText.items[0].text = "$SPY will fall. Untrusted local text.";
  await writeFile(path, JSON.stringify(labelWithText));
  const badLabel = call([path]);
  assert.equal(badLabel.status, 1);
  assert.equal(badLabel.stdout, "");
  await writeFile(path, JSON.stringify(packet));
  const changed = structuredClone(posts);
  changed[0].record.text = "$SPY will fall. Changed synthetic record.";
  const refused = call([path], changed);
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  await assert.rejects(lstat(path), { code: "ENOENT" });
  prepare();
  assert.equal(call(["--withdraw", path], []).status, 0);
  await assert.rejects(lstat(path), { code: "ENOENT" });
  prepare();
  const expired = JSON.parse(await readFile(path, "utf8"));
  expired.expiresAt = localClock(-30);
  await writeFile(path, JSON.stringify(expired));
  const rejectedExpiry = call([path], []);
  assert.equal(rejectedExpiry.status, 1);
  assert.equal(rejectedExpiry.stdout, "");
  await assert.rejects(lstat(path), { code: "ENOENT" });
});

test("the contribution form produces an exact time-limited reply for each eligible ETF",async()=>{
  for(const fund of REVIEW_FUNDS){
    const {text,until}=permissionReply(fund,Date.parse("2026-11-24T16:04:30.542Z"));
    assert.equal(until,Date.parse("2026-11-25T15:04:30.000Z"));
    assert.ok(text.length<300&&!text.includes("\n"));
    const {input,original,consent}=fixture();
    input.entries[0].instrument=fund;
    original.record.text="$"+fund+" will rise.";
    consent.record.text=text;
    const evidence=await collectBlueskyConsent(input,{clock:()=>capturedAt,exclusions:excluded,fetcher:service([original,consent])});
    assert.equal(evidence.approvedPosts,1);
    assert.equal(evidence.native.expiresAt,new Date(until).toISOString());
  }
});

const handle="public.example";
const firstLink="https://bsky.app/profile/"+handle+"/post/3fixtureposta";
const secondLink="https://bsky.app/profile/"+handle+"/post/3fixturepostb";

test("two public links resolve once, match both current handles and yield the same canonical receipt",async()=>{
  const {input,original,consent}=fixture();
  const byUri=await collectBlueskyConsent(input,{clock:()=>capturedAt,exclusions:excluded,fetcher:service([original,consent])});
  const records=[original,consent].map(r=>({...r,author:{...r.author,handle}}));
  const read=service(records),requests:string[]=[];
  const fetcher:typeof fetch=async(endpoint,init)=>{
    const url=new URL(String(endpoint));
    assert.equal(url.host,"public.api.bsky.app");
    requests.push(url.pathname);
    if(url.pathname.endsWith("resolveHandle")){
      assert.equal(url.searchParams.get("handle"),handle);
      assert.equal(init?.credentials,"omit");
      assert.equal(init?.cache,"no-store");
      assert.equal(init?.redirect,"error");
      return Response.json({did:fixtureDid});
    }
    return read(endpoint,init);
  };
  const pair=publicPostPair("SPY",firstLink+"?ref=web",secondLink+"?r=app")!;
  assert.deepEqual(pair,{instrument:"SPY",postUri:firstLink,consentUri:secondLink});
  input.entries=[pair];
  const linked=await collectBlueskyConsent(input,{clock:()=>capturedAt,exclusions:excluded,fetcher});
  assert.deepEqual(requests,["/xrpc/com.atproto.identity.resolveHandle","/xrpc/app.bsky.feed.getPosts"]);
  assert.equal(linked.consentManifestDigest,byUri.consentManifestDigest);
  assert.equal(linked.consentDigest,byUri.consentDigest);
  records[1].author.handle="changed.example";
  await assert.rejects(collectBlueskyConsent(input,{clock:()=>capturedAt,exclusions:excluded,fetcher}),/handle/);
});

test("the link form and intake refuse cross-account pairs, redirects and ambiguous link data",async()=>{
  const {input}=fixture();
  let calls=0;
  const fetcher:typeof fetch=async()=>{calls++;throw Error("Unexpected request")};
  for(const link of [secondLink.replace("https","http"),secondLink.replace("bsky.app","bsky.app.example"),
    secondLink+"?data=extra",secondLink+"/more",secondLink+"#fragment",secondLink+"\n",
    secondLink.replace(handle,"a"),secondLink.replace(handle,"one..test"),secondLink.replace(handle,".test"),
    secondLink.replace(handle,"-bad.test")]){
    assert.equal(publicPostLink(link),null);
  }
  for(const link of [secondLink.replace(handle,"someone.else"),firstLink,firstLink+"?ref=1",secondLink+"?data=extra"]){
    assert.equal(publicPostPair("SPY",firstLink,link),null);
    input.entries=[{instrument:"SPY",postUri:firstLink,consentUri:link}];
    await assert.rejects(collectBlueskyConsent(input,{clock:()=>capturedAt,exclusions:excluded,fetcher}));
  }
  assert.equal(calls,0);
});

test("a direct DID permalink is checked against the same private exclusion list",async()=>{
  const {input,original,consent}=fixture();
  input.entries=[publicPostPair("SPY",firstLink.replace(handle,fixtureDid),secondLink.replace(handle,fixtureDid))!];
  const requests:URL[]=[];
  const fetcher=service([consent,original],requests);
  await assert.rejects(collectBlueskyConsent(input,{clock:()=>capturedAt,exclusions:async()=>({
    actors:[privateIdentifier(fixtureDid)],records:[]}),fetcher}));
  assert.equal(requests.length,0);
  const result=await collectBlueskyConsent(input,{clock:()=>capturedAt,exclusions:excluded,fetcher});
  assert.equal(result.approvedPosts,1);
  assert.equal(requests.length,1);
});
