import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { durableJSON } from "../lib/publication-storage.ts";
import { txoCheck, renderTxo } from "../lib/consensus/private-txo-turnover.ts";
import { parseTxo, txoDate, txoSign, type Turnover } from "../lib/consensus/txo-turnover.ts";
import { estimateTxo, summarizeTxo } from "../scripts/research-txo-turnover.ts";
import { combineReports, fetchReport, sha, verifyReport, verifySchedule } from "../scripts/txo-reports.ts";

const manifest = JSON.parse(readFileSync(new URL("../scripts/txo-releases.json", import.meta.url), "utf-8"));
const dates = ["20260707","20260706","20260703","20260702","20260701","20260630"];
const csv = "日期,賣權成交量,買權成交量,買賣權成交量比率%,賣權未平倉量,買權未平倉量,買賣權未平倉量比率%\r\n" +
  dates.map(d => d + ",1,32,3.13,2,3,66.67\r\n").join("");
const pin = manifest[0];
const url = "https://raw.githubusercontent.com/Conan-try/Taiwan-number-one/" + pin.sha + "/data/raw/PutCallRatio.csv";

test("the board withholds incomplete or edited panel results", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-turnover-"));
  t.after(() => rm(root, { recursive:true, force:true }));
  assert.equal(renderTxo(await txoCheck(root)), "");
  const dir = join(root, ".consensus/private-research/txo-turnover-v1");
  await durableJSON(join(dir, "panel.json"), { inputs: [] });
  assert.equal(await txoCheck(root), "review");
  await durableJSON(join(dir,"result.json"), { promoted:true, dates:200 });
  const card = renderTxo(await txoCheck(root));
  assert.match(card, /Check the dated releases/);
  assert.doesNotMatch(card, /<table>|200/);
});

test("all 82 snapshots are strictly earlier than their US entries with no Labor Day carry", () => {
  const checked = verifySchedule(manifest);
  assert.equal(checked.at(-1)!.target, "2026-10-30");
  assert.equal(checked.find(r => r.date === "2026-09-04")!.target, "2026-09-08");
  assert.throws(() => verifySchedule(manifest.slice(1)));
  for (const at of ["2026-07-07T05:59:59.999Z","2026-07-08T06:00:00.000Z","2026-07-08T00:00:00-02:00"]) {
    assert.throws(() => verifySchedule([{ ...pin, at }, ...manifest.slice(1)]));
  }
  assert.throws(() => verifySchedule([pin, pin, ...manifest.slice(2)]));
});

test("the two denominator checks use integer half-up rounding", () => {
  assert.equal(parseTxo("\uFEFF" + csv)[0].callOpen, 3);
  for (const [a,b] of [["3.13","3.12"], ["66.67","66.66"], ["1,32","1,0"], ["1,32","01,32"],
    ["20260706","20260707"],["20260706","20260705"],["20260707","20260629"], ["買權成交量","Volume"]]) {
    assert.throws(() => parseTxo(csv.replace(a,b)));
  }
  assert.throws(() => txoDate("20260229"));
  assert.throws(() => parseTxo(csv.trim().split("\n").slice(0,6).join("\n")));
});

test("same date changes, missing overlap, and tomorrow's observation must be rejected", () => {
  const data = parseTxo(csv), m = new Map<string, Turnover>();
  combineReports(m, data);
  combineReports(m, data);
  assert.equal(m.size, 6);
  assert.throws(() => combineReports(m, [{ ...data[0], putVolume: 5 }]));
  assert.throws(() => combineReports(m, [{ ...data[5], date: "2026-06-29" }]));
  const delivery = { url, received: pin.at, hash: sha(csv), csv };
  assert.deepEqual(verifyReport(pin, delivery), data);
  assert.throws(() => verifyReport({ ...pin, date: "2026-07-06" }, delivery));
  assert.throws(() => verifyReport(pin, { ...delivery, received: "2026-07-01T00:00:00.000Z" }));
  assert.throws(() => verifyReport(pin, { ...delivery, hash: sha("wrong") }));
  assert.throws(() => verifyReport(pin, { ...delivery, url: url.replace(pin.sha, "main") }));
});

test("a collection is a bounded read of the pinned government file", async () => {
  const request = (content: string, source = url, type = "text/plain"): typeof fetch => async (target, init) => {
    assert.equal(target, url);
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "omit");
    return Object.defineProperty(new Response(content, { headers: { "content-type": type } }), "url", { value: source });
  };
  assert.equal((await fetchReport(pin,request(csv))).hash, sha(csv));
  await assert.rejects(fetchReport(pin, request(csv, url.replace(pin.sha, "main"))));
  await assert.rejects(fetchReport(pin, request(csv, url, "text/html")));
  await assert.rejects(fetchReport(pin, request("x".repeat(5001))));
});

test("a five-day change compares shares on the same basis using an exact tie", () => {
  const data = parseTxo(csv);
  assert.equal(txoSign(data), 0);
  assert.equal(txoSign([{...data[0],putVolume: 2, callVolume: 64}, ...data.slice(1)]), 0);
  assert.equal(txoSign([{...data[0],callVolume: 33}, ...data.slice(1)]), 1);
  assert.equal(txoSign([{...data[0],putVolume: 2}, ...data.slice(1)]), -1);
  assert.throws(() => txoSign(data.slice(1)));
  assert.throws(() => txoSign([...data].reverse()));
});

test("the last 60 completed sessions alone set the base and reference", () => {
  const past = Array.from({length:60}, (_,i) => ({open:1,close:i<30 ? 2 : 1}));
  assert.deepEqual(estimateTxo("SPY", 1, past), {direction:1, base:0.5, coin:0.5, prior:0.5, candidate:0.55});
  assert.equal(estimateTxo("TLT", 1, past).candidate, 0.45);
  assert.equal(estimateTxo("IWM", -1, Array(60).fill({open:2,close:1})).candidate, 0.01);
  assert.equal(estimateTxo("QQQ", 1, Array(60).fill({open:1,close:2})).candidate, 0.99);
  assert.throws(() => estimateTxo("DIA", 1, past.slice(1)));
  assert.throws(() => estimateTxo("DIA", 2, past));
  const row = {...estimateTxo("DIA", 1, past), target:"2026-07-08", up:1, tie:false};
  const flat = {...estimateTxo("DIA", 0, past), target:"2026-07-09", up:0, tie:true};
  const r = summarizeTxo("DIA", [row, flat]);
  assert.deepEqual([r.targets, r.correct, r.direct, r.calls, r.ties, r.against[0].correct], [2,2,1,1,1,1]);
  assert.ok(Math.abs(r.brier - (0.45**2 + 0.5**2)/2) < 1e-12);
  assert.throws(() => summarizeTxo("DIA", [row, row]));
});
