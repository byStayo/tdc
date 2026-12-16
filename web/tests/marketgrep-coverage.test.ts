import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { captureWsbCheck, readWsbCheck, wsbTerms, wsbHistory, wsbDates, wsbCheck } from "../lib/consensus/marketgrep-coverage.ts";
import { exchangeSessions } from "../lib/consensus/exchange-calendar.ts";

const cutoff = "2026-12-14T12:45:00.000Z";
const dates = exchangeSessions("2026-11-20", "2026-12-11");
const template = (day: string) => [
  { session: "premarket", report_date: day, updated_at: day + " 12:44:02.000004+00:00", score: 0, posts: 12, comments: 100 },
  { session: "postclose", report_date: day, updated_at: day + " 21:00:00.000001+00:00", score: 0.1, posts: 20, comments: 60 },
];
const sample = () => [...dates, "2026-11-26"].flatMap(template);

test("compare only real NYSE dates, distinguish Thanksgiving and the early closing bell, and omit content", () => {
  const rows = sample().reverse();
  const short = rows.find(row => row.report_date === "2026-11-27" && row.session === "postclose")!;
  short.updated_at = "2026-11-27 18:00:00.000001+00:00";
  const checked = wsbDates(rows.map(r => ({ ...r, events: "private detail", mood: "free text" })), cutoff);
  assert.deepEqual(checked, { paired: dates, invalid: [] });
  assert.equal(checked.paired.length, 15);
  short.updated_at = "2026-11-27 18:00:00.000000+00:00";
  assert.deepEqual(wsbDates(rows, cutoff).invalid, ["2026-11-27"]);
});

test("the actual New York reporting date survives a UTC rollover and expires at midnight", () => {
  const rows = sample();
  const post = rows.find(r => r.report_date === "2026-12-11" && r.session === "postclose")!;
  post.updated_at = "2026-12-12 01:06:59.725119+00:00";
  assert.deepEqual(wsbDates(rows, cutoff).invalid, []);
  post.updated_at = "2026-12-12 05:00:00.000000+00:00";
  assert.deepEqual(wsbDates(rows, cutoff).invalid, ["2026-12-11"]);
  post.updated_at = "2026-12-12 00:00:00-05:00";
  assert.throws(() => wsbDates(rows, cutoff), /source clock/);
});

test("reject missing, duplicate and mistimed reports instead of treating a premarket or weekend opinion as a close", () => {
  const rows = sample(), day = dates.at(-1)!;
  const pre = rows.find(r => r.report_date === day && r.session === "premarket")!;
  const post = rows.find(r => r.report_date === day && r.session === "postclose")!;
  const others = rows.filter(r => r !== post);
  assert.deepEqual(wsbDates(others, cutoff).invalid, [day]);
  assert.deepEqual(wsbDates([...rows, post], cutoff).invalid, [day]);
  for (const edit of [{ score: 1.6 }, { score: "-0.2" }, { score: null }, { posts: 0 }, { comments: 0.5 }, { session: "weekend" },
  { updated_at: day + " 15:30:00+00:00" }, { updated_at: "2026-12-14 13:00:00+00:00" }])
    assert.deepEqual(wsbDates([...others, { ...post, ...edit }], cutoff).invalid, [day]);
  pre.updated_at = day + " 14:30:00.000000+00:00";
  assert.deepEqual(wsbDates(rows, cutoff).invalid, [day]);
});

test("withhold an unrecognised licence before processing any numerical observations", () => {
  const runs = sample();
  assert.throws(() => wsbCheck({ runs, count: runs.length, _license: "free" }, cutoff), /licence/);
  assert.throws(() => wsbCheck(null, cutoff), /licence/);
  assert.throws(() => wsbCheck(null, "2026-12-13"), /cutoff/);
});


test("deny a changed link, redirects, malformed JSON and crossing midnight without retaining source material", async () => {
  const root = await mkdtemp(join(tmpdir(), "tdc-coverage-"));
  try {
    const headers = { "Content-Type": "application/json", Link: `<${wsbTerms}>; rel="license"` };
    const response = (raw: string, patch?: ResponseInit) => async (url: URL | RequestInfo, init?: RequestInit) => {
      assert.equal(String(url), wsbHistory + "?limit=40&markdown=false");
      assert.equal(init?.redirect, "error");
      return new Response(raw, { headers, ...patch });
    };
    for (const [fetcher, reason] of [
      [response("private", { headers: { ...headers, Link: "<https://invalid.example/>" } }), /unavailable/],
      [response("private", { status: 302 }), /unavailable/],
      [response("private", { status: 206 }), /unavailable/],
      [response("private"), /Malformed/],
      [response('{"runs":[]}'), /licence/],
      [response("x".repeat(1000001)), /too large/],
    ] as const) await assert.rejects(captureWsbCheck(root, fetcher, () => cutoff), reason);
    const ids = ["2026-12-14T04:59:59.999Z", "2026-12-14T05:00:00.000Z"];
    await assert.rejects(captureWsbCheck(root, response("private"), () => ids.shift()!), /day changed/);
    assert.equal(await readWsbCheck(root, cutoff), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});
