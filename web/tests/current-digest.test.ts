import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, rm, chmod } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { newsletterSources } from "../lib/newsletter-sources.ts";
import { durableJSON, durableDirectory } from "../lib/publication-storage.ts";
import { currentStockDiscussion } from "../lib/consensus/stocktwits-reader.ts";
import { renderDiscussionCoverage } from "../lib/consensus/private-study-board.ts";
import { socialStatus } from "../lib/consensus/private-social-status.ts";
import { currentDigest } from "../lib/consensus/current-digest.ts";
import { X_STANCE_METHOD, BLUESKY_METHOD } from "../lib/consensus/bluesky.ts";
import { X_POST_TEXT_METHOD } from "../lib/consensus/x-post-text.ts";
import { INSTRUMENTS } from "../lib/consensus/types.ts";
import { collectStocktwits } from "../lib/consensus/stocktwits.ts";

const cutoff = new Date(Date.now() - 15_000).toISOString();
const asOf = new Date().toISOString();
const expiresAt = new Date(Date.parse(cutoff) + 86_400_000).toISOString();
const counted = { upward: 2, downward: 1, mixed: 4, unclassified: 3 };
const readings = INSTRUMENTS.map(instrument => ({ instrument, participants: 10, counts: counted }));
const newsletter = {
  schemaVersion: 1, cutoff, expiresAt,
  newsletters: newsletterSources.map(([name, host]) => ({
    name, feed: "https://" + host + "/feed", status: "ok",
    entries: [{ at: cutoff, title: "private headline", url: "https://" + host + "/p/reading-only" }],
  })),
};

async function folder(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "current-social-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await durableDirectory(join(root, ".editorial"), 0o700);
  const path = (key: string) => join(root, ".editorial", key + ".json");
  return { root, path, save: (key: string, data: unknown) => durableJSON(path(key), data) };
}
const stock = () => collectStocktwits(cutoff, async input => {
  const fund = new URL(String(input)).pathname.split("/").at(-1)!.split(".")[0];
  const i = INSTRUMENTS.findIndex(x => x === fund) - 1;
  const symbol = { symbol: fund, id: [7271, 9581, 5930, 4979, 7428][i], region: "US",
    exchange: ["NYSEArca", "NASDAQ", "NYSEArca", "NYSEArca", "NASDAQ"][i], instrument_class: "ExchangeTradedFund" };
  const messages = Array.from({ length: i === 4 ? 9 : 14 }, (_, n) => ({
    id: 1000000 + i * 100 - n, user: { id: 200000 + n, name: "private handle" }, symbols: [symbol],
    body: "$" + fund + " will rise. Example " + n, entities: { sentiment: { basic: "Bullish" } },
    created_at: new Date(Date.parse(cutoff) - n * 1000).toISOString().slice(0, 19) + "Z",
  }));
  return new Response(JSON.stringify({ messages, symbol, cursor: { more: false }, response: { status: 200 } }),
    { headers: { "content-type": "application/json", date: new Date().toUTCString() } });
});

test("weekday readings survive expiry of a manual bundle without reusing or extending its clock", async t => {
  const { root, save, path } = await folder(t);
  const noNetwork = t.mock.method(globalThis, "fetch", async () => { throw Error("Unexpected provider request"); });
  const stale = new Date(Date.parse(cutoff) - 86_400_000).toISOString();
  await save("following-digest", { ...newsletter, cutoff: stale, expiresAt: cutoff, instagram: { status: "ok" } });
  await save("newsletter-digest", newsletter);
  await save("stocktwits-current", await stock());
  const now = await currentDigest(root, asOf);
  assert.equal(now.accounts.instagram, "No current check");
  assert.equal(now.newsletters?.rows.length, 6);
  assert.equal(now.firstExpiry, expiresAt);
  assert.equal(now.stocktwits?.rows[0].hour?.summary?.people, 14);
  assert.deepEqual(now.stocktwits?.rows[0].day?.summary?.tone, countedTone());
  assert.deepEqual(now.stocktwits?.rows.at(-1)?.recent, { stop: "end", summary: null });
  assert.doesNotMatch(JSON.stringify(now), /private handle|private headline|reading-only|Example|https?:/);
  const delivery = (await socialStatus(root, asOf)).discussion;
  assert.ok(delivery);
  assert.equal(delivery.rows.at(-1)?.day, "Below minimum");
  const html = renderDiscussionCoverage(delivery);
  assert.ok(html.includes("Text and tags") && html.includes("npm run editorial:digest"));
  assert.doesNotMatch(JSON.stringify(delivery) + html, /upward|downward|private handle|Example|14 authors/i);
  assert.equal(renderDiscussionCoverage((await socialStatus(root, expiresAt)).discussion), "");
  assert.equal((await currentDigest(root, expiresAt)).firstExpiry, null);
  await chmod(path("stocktwits-current"), 0o644);
  assert.equal((await currentDigest(root, asOf)).stocktwits, null);
  assert.equal((await currentDigest(root, asOf)).newsletters?.rows.length, 6);
  assert.equal(noNetwork.mock.callCount(), 0);
});

function countedTone() {
  return { upward: 14, downward: 0, mixed: 0, unclassified: 0 };
}

test("the anonymous totals reject untrusted fields, stale data and contradictions", async () => {
  const sample = await stock();
  const first = sample.discussion.rows[0].day!.summary!;
  assert.ok(currentStockDiscussion(sample, asOf));
  assert.equal(currentStockDiscussion(sample, expiresAt), null);
  assert.equal(currentStockDiscussion(sample, new Date(Date.parse(cutoff) - 1).toISOString()), null);
  first.people++;
  assert.equal(currentStockDiscussion(sample, asOf), null);
  first.people--;
  first.tags!.downward = 1;
  assert.equal(currentStockDiscussion(sample, asOf), null);
  first.tags!.upward--;
  assert.equal(currentStockDiscussion(sample, asOf), null);
  first.tags!.downward = 0;
  first.tags!.upward++;
  first.direct = { upward: 5, downward: 5 };
  assert.equal(currentStockDiscussion(sample, asOf), null);
  first.direct = sample.readings[0].claims?.direct ?? null;
  assert.ok(currentStockDiscussion(sample, asOf));
  Object.assign(first, { person: "private handle" });
  assert.equal(currentStockDiscussion(sample, asOf), null);
});

test("public search and the private professional-profile read retain independent cutoffs and caps", async t => {
  const { root, save } = await folder(t);
  const x = { classifier: X_STANCE_METHOD, textMethod: X_POST_TEXT_METHOD, status: "ok", mode: "public_search",
    cutoff, expiresAt, readings, queries: INSTRUMENTS.slice(1).map(instrument =>
      ({ instrument, failed: false, truncated: instrument === "SPY" })) };
  const earlierExpiry = new Date(Date.parse(cutoff) + 3600000).toISOString();
  await save("following-digest", { ...newsletter, expiresAt: earlierExpiry, x });
  const instagram = { schemaVersion: 1, privateOnly: true, cutoff, expiresAt, status: "ok", classifier: BLUESKY_METHOD,
    minimum: 10, accounts: 12, unavailableAccounts: 0, truncated: true, readings };
  await save("instagram-current", instagram);
  const all = await currentDigest(root, asOf);
  assert.equal(all.firstExpiry, earlierExpiry);
  assert.equal(all.nativeX?.source, "Public search");
  assert.deepEqual(all.nativeX?.rows.map(r => r.capped), [true, false, false, false, false]);
  assert.ok(all.nativeInstagram?.rows.every(r => r.capped));
  const later = await currentDigest(root, earlierExpiry);
  assert.equal(later.nativeX, null);
  assert.equal(later.nativeInstagram?.expiresAt, expiresAt);
  x.queries[3].failed = true;
  await save("following-digest", { ...newsletter, x });
  await save("instagram-current", { ...instagram, unavailableAccounts: 1 });
  const failed = await currentDigest(root, asOf);
  assert.equal(failed.nativeX, null);
  assert.equal(failed.nativeInstagram, null);
  assert.equal(failed.voting, false);
});

test("stale, cross-origin or corrupt article inventory cannot qualify", async t => {
  const { root, save } = await folder(t);
  const invalid = structuredClone(newsletter);
  invalid.newsletters[0].entries[0].url = "https://example.org/p/other";
  await save("newsletter-digest", invalid);
  assert.equal((await currentDigest(root, asOf)).firstExpiry, null);
  await save("newsletter-digest", { ...newsletter, expiresAt: "bad" });
  assert.equal((await currentDigest(root, asOf)).firstExpiry, null);
  await assert.rejects(currentDigest(root, "missing"));
});
