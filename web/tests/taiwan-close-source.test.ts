import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeURL } from "../lib/consensus/public-source.ts";
import { collectTaiwan, TWSE_SERIES, twseURL } from "../lib/consensus/taiwan.ts";
import { prepareTaiwanClose, TaiwanCloseConflict, verifyTaiwanClose } from "../lib/consensus/taiwan-close-source.ts";
import { verifyCollectedSources } from "../lib/consensus/history.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const price = "發行量加權股價指數", total = "發行量加權股價報酬指數";
const calendar = ["名稱,日期,星期,說明", "國曆新年開始交易日,1150102,五,x", "農曆春節前最後交易日,1150211,三,x",
  "市場無交易，僅辦理結算交割作業,1150212,四,x", "農曆春節後開始交易日,1150223,一,x", "和平紀念日,1150227,五,x",
  "和平紀念日,1150228,六,x", "勞動節,1150501,五,x", "端午節,1150619,五,x", "中秋節,1150925,五,x",
  "國慶日,1151009,五,x", "國慶日,1151010,六,x"].join("\n");
const date = "2026-12-02", at = date + "T11:30:00.000Z";
const original = (text: string, retrievedAt = at) => ({ text, sha256: createHash("sha256").update(text).digest("hex"), retrievedAt });
const path = (root: string) => join(root, ".consensus/private-twse-early/v1/" + date + ".json");
async function temp(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "tdc-tw-confirm-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
function fixtures(target = date, change = (s: string) => s) {
  const first = target === "2026-12-01";
  const today = first ? "1151201" : "1151202";
  const receipt = target + "T11:30:00.000Z";
  const daily = ["日期,指數/報酬指數,收盤指數,漲跌(+/-),漲跌點數,漲跌百分比(%),特殊處理註記",
    today + "," + price + ",101.00,+,1.00,1.00,", "臺灣50報酬指數,,,,,", today + "," + total + ",198.00,-,2.00,-1.00,"].join("\n");
  const source = async (url: string) => {
    safeURL(url);
    if (url.includes("holidaySchedule")) return original(calendar, receipt);
    if (url.includes("MI_INDEX")) return original(change(daily), receipt);
    const nov = url.endsWith("20261101");
    const days = nov ? Array.from({ length: 30 }, (_, i) => "11511" + String(i + 1).padStart(2, "0"))
      .filter(d => ![6, 0].includes(new Date("2026-11-" + d.slice(-2)).getUTCDay())) : first ? [today] : ["1151201", today];
    const rows = days.map(d => d + "," + (url.includes("MFI94U") ? d === today ? "198.00" : "200.00" :
      "100.00,103.00,99.00," + (d === today ? "101.00" : "100.00")));
    return original(change([url.includes("MFI94U") ? "日　期," + total : "日期,開盤指數,最高指數,最低指數,收盤指數", ...rows].join("\n")), receipt);
  };
  return { source, now: () => receipt };
}
async function api(level = "198.00", dayOnly = false) {
  return collectTaiwan(async url => {
    const entries = url === twseURL(TWSE_SERIES[1]) ?
      [{ Date: "1151201", TAIEXTotalReturnIndex: "200.00" }, { Date: "1151202", TAIEXTotalReturnIndex: level }] :
      ["100.00", "101.00"].map((ClosingIndex, i) => ({
        Date: "115120" + (i + 1), OpeningIndex: "100.00",
        HighestIndex: "103.00", LowestIndex: "99.00", ClosingIndex
      }));
    return original(JSON.stringify(dayOnly ? entries.slice(0, 1) : entries));
  }, () => at);
}

test("complete price and return rows survive only the named empty unrelated slots and freeze one timed receipt", async t => {
  const root = await temp(t), { source, now } = fixtures();
  assert.equal((await verifyTaiwanClose(root, [], at)).status, "no_confirmation");
  const first = await prepareTaiwanClose(root, source, now, 0);
  assert.equal(first.status, "confirmed");
  if (first.status !== "confirmed") throw Error();
  assert.equal(first.previous, "2026-12-01");
  assert.equal(first.unrelatedBlanks, 1);
  assert.equal(first.sourceReads, 4);
  assert.equal((await stat(path(root))).mode & 0o077, 0);
  const again = await prepareTaiwanClose(root, async () => { throw Error("unexpected request"); }, now, 0);
  assert.deepEqual(again, { ...first, sourceReads: 0 });
  const signals = await api();
  const matched = await verifyTaiwanClose(root, signals, at);
  assert.equal(matched.status, "matched");
  if (matched.status === "matched") assert.deepEqual(matched.confirmed, TWSE_SERIES.map(s => s.id));
  assert.equal((await verifyTaiwanClose(root, await api(undefined, true), at)).status, "awaiting_api");
  assert.equal((await verifyTaiwanClose(root, signals.slice(0, 1), at)).status, "awaiting_api");
  await assert.rejects(verifyTaiwanClose(root, await api("198.01"), at), /differs/);
  const edit = await api(); edit[0].metrics[1].value = 100.01;
  await assert.rejects(verifyTaiwanClose(root, edit, at));
  await assert.rejects(verifyTaiwanClose(root, [signals[0], ...signals], at), /Duplicate/);
  await assert.rejects(verifyCollectedSources(root, { signals: await api("198.01"), cutoff: at, issuedAt: at } as Snapshot), /differs/);
  await assert.rejects(verifyTaiwanClose(root, signals, date + "T11:29:59.999Z"), /checksum/);
});

test("a new month requires two prior monthly records and the exact prior calendar close", async t => {
  const root = await temp(t), { source, now } = fixtures("2026-12-01");
  const report = await prepareTaiwanClose(root, source, now, 0);
  assert.equal(report.status, "confirmed");
  if (report.status === "confirmed") { assert.equal(report.previous, "2026-11-30"); assert.equal(report.sourceReads, 6); }
  const missing = fixtures("2026-12-01", s => s.replace(/\n1151130,.*/, ""));
  await assert.rejects(prepareTaiwanClose(await temp(t), missing.source, missing.now, 0), /incomplete/);
});

test("closed Taiwan date, US weekend and out-of-window receipts cannot create a change", async t => {
  const root = await temp(t), { source } = fixtures("2026-09-25");
  assert.equal((await prepareTaiwanClose(root, source, () => "2026-09-25T12:00:00.000Z", 0)).status, "exchange_closed");
  for (const instant of ["2026-12-05T12:00:00.000Z", date + "T05:29:59.999Z", date + "T14:30:00.000Z"]) {
    assert.equal((await prepareTaiwanClose(root, async () => { throw Error("read"); }, () => instant, 0)).status, "outside_window");
  }
  const f = fixtures();
  await assert.rejects(prepareTaiwanClose(root, async url => ({ ...await f.source(url), retrievedAt: date + "T05:29:59.999Z" }), f.now, 0));
});
test("bad comparison, unexpected date, missing value, duplicate, range and schema fail before any delivery is saved", async t => {
  for (const [before, after] of [
    ["198.00,-,2.00", "198.00,-,2.01"], ["198.00,-,2.00,-1.00", "198.00,-,2.00,-1.03"],
    ["1151202," + total, "1151201," + total], ["臺灣50報酬指數,,,,,", total + ",,,,,"],
    ["臺灣50報酬指數,,,,,", "臺灣50報酬指數,123.00,,,,"],
    ["臺灣50報酬指數,,,,,", "臺灣50報酬指數,,,,,\n臺灣50報酬指數,,,,,"],
    ["臺灣50報酬指數,,,,,", "1151202," + total + ",198.00,-,2.00,-1.00,"],
    ["1151201,200.00\n", ""], ["1151202,198.00", "1151202,198.001"],
    ["103.00,99.00", "99.00,99.00"], ["收盤指數", "unknown"]
  ]) {
    const root = await temp(t), f = fixtures(date, s => s.replace(before, after));
    await assert.rejects(prepareTaiwanClose(root, f.source, f.now, 0), before.startsWith("198.00") ? TaiwanCloseConflict : Error, before);
    await assert.rejects(stat(path(root)), { code: "ENOENT" });
  }
});
test("cached files fail closed for content, identity, late receipt, or malformed private data", async t => {
  const root = await temp(t), f = fixtures();
  await prepareTaiwanClose(root, f.source, f.now, 0);
  const body = await readFile(path(root), "utf8");
  for (const copy of [body.replace("198.00", "198.01"), body.replace("MFI94U", "MI_INDEX"),
  body.replace(at, date + "T11:31:00.000Z"), "null"]) {
    await writeFile(path(root), copy);
    await assert.rejects(prepareTaiwanClose(root, f.source, f.now, 0));
    await assert.rejects(verifyTaiwanClose(root, await api(), at));
    assert.equal(await readFile(path(root), "utf8"), copy);
  }
});
test("only the two exact monthly paths are allowed", () => {
  const url = "https://www.twse.com.tw/indicesReport/MI_5MINS_HIST?response=open_data&date=20261201";
  safeURL(url);
  for (const wrong of [url + "&x=y", url.replace("1201", "1202"), url.replace("HIST", "OTHER"), url.replace("open_data", "json")])
    assert.throws(() => safeURL(wrong));
});
