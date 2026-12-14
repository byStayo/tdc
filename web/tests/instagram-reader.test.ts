import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverInstagram, metaIssue, metaVersion } from "../lib/consensus/instagram-reader.ts";
import { socialStatus } from "../lib/consensus/private-social-status.ts";
import { acquirePublicationLock } from "../lib/publication-lock.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { checkInstagramSetup, collectInstagram, instagramOnly, weekdayFreeFeeds } from "../scripts/collect-following-feeds.ts";

const example = "sample-only", username = "sampleowner";
const names = Array.from({ length: 10 }, (_, i) => "sampleprofile" + i);
const config = { graphVersion: metaVersion, token: example, handles: names, accountId: "890000001" };
const input = { username, token: example, handles: names };
const registration = "b".repeat(32);
const scopes = ["instagram_basic", "pages_show_list", "pages_read_engagement", "instagram_manage_insights"];
const permissions = (declined = "") => ({ data: scopes.map(permission => ({ permission, status: permission === declined ? "declined" : "granted" })) });
const linked = { id: config.accountId, username };
const pages = {
  data: [{ id: "41" }, { id: "42", instagram_business_account: { id: "53", username: "elsewhere" } },
  { id: "43", instagram_business_account: linked }]
};
const at = () => new Date(Date.now() - 100_000).toISOString().slice(0, 19) + "+0000";
function post(i: number, d = at()) {
  return {
    business_discovery: {
      id: "88888000" + i, username: names[i], media: {
        data: [
          { timestamp: d, caption: "Unretained #SPY will rise." },
          { timestamp: d, caption: "Unretained #QQQ will fall." }
        ]
      }
    }
  };
}
const index = (url: URL) => Number(/username\(sampleprofile(\d+)\)/.exec(url.searchParams.get("fields") ?? "")![1]);
function api(t: TestContext, get: (url: URL) => Response) {
  const calls: URL[] = [];
  const errors: string[] = [];
  t.mock.method(globalThis, "fetch", async (address: string, init: RequestInit) => {
    const url = new URL(address);
    calls.push(url);
    if (url.origin !== "https://graph.facebook.com" || !url.pathname.startsWith("/" + metaVersion + "/") ||
      init.credentials !== "omit" || init.method !== "GET" || init.redirect !== "error" || !init.signal ||
      new Headers(init.headers).get("Authorization") !== "Bearer " + example || address.includes(example)) errors.push("request");
    return get(url);
  });
  t.after(() => assert.deepEqual(errors, []));
  return calls;
}
async function sample(t: TestContext) {
  const project = await mkdtemp(join(tmpdir(), "tdc-ig-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  const dir = join(project, ".editorial");
  const file = join(dir, "instagram-current.json"), settings = join(dir, "following-config.json"),
    flag = join(dir, "instagram-weekday.json");
  const setup = async (r = registration) => {
    await durableJSON(settings, { instagram: { ...config, registration: r }, xPublic: { bearerToken: "unrelated-test-only" } });
    await durableJSON(flag, { schemaVersion: 1, registration });
  };
  return { project, file, settings, flag, setup };
}

test("Meta setup selects the requested linked professional account, verifies all profiles and stores aggregates only", async t => {
  const { project, file } = await sample(t);
  const calls = api(t, u => {
    if (u.pathname.endsWith("/permissions")) return Response.json(permissions());
    if (u.pathname.endsWith("/accounts")) return Response.json(pages);
    return Response.json(post(index(u)));
  });
  const result = await checkInstagramSetup(project, input);
  assert.deepEqual(result, { status: "verified", accountId: config.accountId, graphVersion: metaVersion, funds: 2 });
  assert.equal(calls.length, 12);
  assert.ok(calls.slice(2).every(u => u.pathname === "/" + metaVersion + "/" + config.accountId));
  assert.equal(calls[1].searchParams.get("fields"), "id,instagram_business_account{id,username}");
  const raw = await readFile(file, "utf8");
  assert.doesNotMatch(raw, /Unretained|sampleprofile|sampleowner|sample-only|8888800|890000001|https:/);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const data = JSON.parse(raw);
  assert.deepEqual(data.sample, ["SPY", "QQQ"]);
  assert.equal(data.classifier, "bluesky-market-stance-v3");
  assert.equal(data.readings.find((r: { instrument: string }) => r.instrument === "IWM").counts, null);
  assert.equal((await socialStatus(project, data.cutoff)).instagram, "Read completed");
  assert.equal((await socialStatus(project, data.expiresAt)).instagram, "No current check");
});

test("scope denial, mismatched accounts, duplicates and incomplete page listing do not select an account", async t => {
  let scope = permissions("instagram_manage_insights");
  let accounts: unknown = pages;
  const calls = api(t, u => Response.json(u.pathname.endsWith("permissions") ? scope : accounts));
  await assert.rejects(discoverInstagram(input), e => metaIssue(e) === "permissions");
  assert.equal(calls.length, 1);
  scope = permissions();
  await assert.rejects(discoverInstagram({ ...input, username: "absent" }), e => metaIssue(e) === "profile");
  accounts = { data: [...pages.data, { id: "44", instagram_business_account: { ...linked, id: "76" } }] };
  await assert.rejects(discoverInstagram(input), e => metaIssue(e) === "profile");
  accounts = { ...pages, paging: { next: "https://example.org", cursors: { after: "same" } } };
  await assert.rejects(discoverInstagram(input), e => metaIssue(e) === "invalid");
  assert.equal(calls.at(-1)!.searchParams.get("after"), "same");
});

test("owner opt-in is required and a competing digest, stale marker or unsafe config leaves external accounts untouched", async t => {
  const { project, setup, settings, flag, file } = await sample(t);
  const calls = api(t, u => Response.json(post(index(u))));
  assert.equal((await instagramOnly(project)).status, "off");
  await setup("a".repeat(32));
  assert.equal((await instagramOnly(project)).status, "unavailable");
  await setup();
  await chmod(settings, 0o644);
  assert.equal((await instagramOnly(project)).status, "unavailable");
  await chmod(settings, 0o600);
  const release = await acquirePublicationLock(project, "concurrent", "following-digest.lock");
  try { await assert.rejects(instagramOnly(project), /lock is busy/); } finally { await release(); }
  assert.equal(calls.length, 0);
  const run = await instagramOnly(project);
  assert.equal(run.status, "ok");
  assert.equal(calls.length, 10);
  const content = await readFile(file, "utf8");
  assert.equal((await socialStatus(project, JSON.parse(content).cutoff)).weekdayInstagram, "Opted in");
  await rm(flag);
  assert.equal((await instagramOnly(project)).status, "off");
  assert.equal(await readFile(file, "utf8"), content);
  assert.equal(calls.length, 10);
});

test("an expired grant or rate limit stops once and never persists provider messages or previous readings", async t => {
  const { project, file, setup } = await sample(t); await setup();
  let code = 190;
  const calls = api(t, () => Response.json({ error: { code, message: "User text is private" } }, { status: 400 }));
  for (const [wanted, expected] of [[190, "Renew the Meta grant"], [10, "Review Meta permissions"], [4, "Rate limit"]] as const) {
    code = wanted;
    assert.equal((await instagramOnly(project)).status, "unavailable");
    const data = await readFile(file, "utf8");
    assert.doesNotMatch(data, /User text|sample-only|sampleprofile/);
    assert.deepEqual(JSON.parse(data).readings, []);
    assert.equal((await socialStatus(project, JSON.parse(data).cutoff)).instagram, expected);
  }
  assert.equal(calls.length, 3);
});

test("a bad date, a duplicate source or partial panel cannot pass setup or keep the other nine readings", async t => {
  const { project, file } = await sample(t);
  let duplicate = false;
  api(t, u => {
    if (u.pathname.endsWith("/permissions")) return Response.json(permissions());
    if (u.pathname.endsWith("/accounts")) return Response.json(pages);
    const i = index(u), p = post(i);
    if (i === 9) {
      if (duplicate) p.business_discovery.id = post(0).business_discovery.id;
      else p.business_discovery.media.data[0].timestamp = "2026-02-30T10:00:00Z";
    }
    return Response.json(p);
  });
  assert.equal((await checkInstagramSetup(project, input)).status, "unavailable");
  await assert.rejects(readFile(file), { code: "ENOENT" });
  duplicate = true;
  const report = await collectInstagram(config, new Date().toISOString());
  assert.equal(report.status, "partial");
  assert.deepEqual(report.readings, []);
});

test("the publisher can add the approved Meta check under one lock while independent sources finish without paid access", async t => {
  const { project, setup } = await sample(t);
  await setup();
  let counted = 0; const unexpected: string[] = [];
  t.mock.method(globalThis, "fetch", async (s: string, init: RequestInit) => {
    const u = new URL(String(s));
    if (u.hostname === "graph.facebook.com") { counted++; return Response.json(post(index(u))); }
    if (new Headers(init.headers).has("Authorization") || u.host === "api.x.com") unexpected.push(u.host);
    return new Response(null, { status: 503 });
  });
  const report = await weekdayFreeFeeds(project, true);
  assert.equal(report.instagram?.status, "ok");
  assert.equal(report.status, "partial");
  assert.equal(report.reading.status, "unavailable");
  assert.equal(counted, 10);
  assert.deepEqual(unexpected, []);
  assert.doesNotMatch(JSON.stringify(report), /Unretained|sample-only|8888800|participants|readings/);
});
