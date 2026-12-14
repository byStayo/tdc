import test from "node:test";
import assert from "node:assert/strict";
import {publicText} from "../lib/consensus/public-source.ts";
import {readWithOneReconnect} from "../lib/consensus/source-failure.ts";

const schedule = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";

test("an interrupted official stream starts over once at the same URL", async () => {
  const urls: string[] = [];
  const doc = await readWithOneReconnect(url => publicText(url, async req => {
    urls.push(String(req));
    if (urls.length === 1) return new Response(new ReadableStream({
      pull(controller) { controller.error(Error("connection closed")); }
    }));
    return new Response("complete");
  }), schedule);
  assert.deepEqual(urls, [schedule, schedule]);
  assert.equal(doc.text, "complete");
});

test("a broken connection has a hard stop and any HTTP failure is final", async () => {
  await Promise.all([0, 403, 404, 408, 429, 503].map(async status => {
    let attempts = 0;
    await assert.rejects(readWithOneReconnect(url => publicText(url, async () => {
      attempts++;
      if (!status) throw Error("offline");
      return new Response("no delivery", {status});
    }), schedule));
    assert.equal(attempts, status ? 1 : 2);
  }));
});
