import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeURL } from "../lib/consensus/public-source.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { verifyTaiwanOriginal, extractTaiwanReturn } from "../lib/consensus/taiwan-originals.ts";
import { taiwanDatedIdentity } from "../lib/consensus/taiwan-dated.ts";
import { collectTaiwan, collectTaiwanForPublication, TWSE_SERIES, twseURL, validateTaiwan } from "../lib/consensus/taiwan.ts";
import { prepareTaiwanClose, TaiwanCloseConflict, verifyTaiwanClose, resolveTaiwanDated } from "../lib/consensus/taiwan-close-source.ts";
import { observationDigest, verifyCollectedSources } from "../lib/consensus/history.ts";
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

function lagging(root: string, opts: { at?: string; open?: string; level?: string; day?: string; noPrice?: boolean } = {}) {
  const calls = [0, 0];
  const receipt = opts.at ?? date + "T12:01:00.000Z";
  const read = async (url: string) => {
    const index = TWSE_SERIES.findIndex(s => twseURL(s) === url);
    if (index < 0) throw Error("No other series requested for this fixture");
    calls[index]++;
    if (opts.noPrice && !index) return original("{}", receipt);
    const Date = opts.day ?? "1151201";
    const row = index ? { Date, TAIEXTotalReturnIndex: opts.level ?? "200.00" }
      : { Date, OpeningIndex: opts.open ?? "100.00", HighestIndex: "103.00", LowestIndex: "99.00", ClosingIndex: "100.00" };
    return original(JSON.stringify([row]), receipt);
  };
  const run = async () => {
    const signals = await collectTaiwanForPublication(read, () => receipt, root);
    return { cutoff: receipt, issuedAt: receipt, signals: signals.filter(s => s.id.startsWith("twse-")) } as Snapshot;
  };
  return { read, run, calls, receipt };
}

test("same exchange files can supply today's two closes when both OpenAPI copies end exactly one session earlier", async t => {
  const root = await temp(t), { source, now } = fixtures();
  await prepareTaiwanClose(root, source, now, 0);
  const delivery = lagging(root);
  const snapshot = await delivery.run();
  assert.deepEqual(delivery.calls, [1, 1]);
  assert.equal(observationDigest(snapshot), observationDigest({ ...snapshot, signals: await api() }));
  assert.notEqual(observationDigest(snapshot), observationDigest({ ...snapshot, signals: await api("198.01") }));
  assert.equal(snapshot.signals.length, 2);
  for (const [i, s] of snapshot.signals.entries()) {
    assert.equal(s.source.observedAt, date);
    assert.equal(s.source.url, "https://www.twse.com.tw/indicesReport/" + TWSE_SERIES[i].path + "?response=open_data&date=20261201");
    validateSourceCitation(s.source.url);
    validateTaiwan(s);
    assert.equal(s.source.retrievedAt, delivery.receipt);
    assert.equal(s.source.releasedAt, null);
    assert.match(s.source.attribution, /Daily closing market information/);
    assert.equal(s.twseDated?.daily.receivedAt, at);
    assert.equal(s.twseDated?.apiTotal.receivedAt, delivery.receipt);
    assert.equal(s.scores.daily, null);
    assert.deepEqual(s.directionalInstruments, []);
    assert.equal(s.series.length, 2);
  }
  assert.deepEqual(snapshot.signals[0].metrics.map(m => m.value).slice(0, 4), [101, 100, 103, 99]);
  assert.equal(snapshot.signals[1].series.at(-1)?.value, 198);
  assert.equal((await verifyTaiwanClose(root, snapshot.signals, snapshot.cutoff)).status, "matched");
  await verifyCollectedSources(root, snapshot);
  for (const fund of ["SPY", "QQQ", "IWM", "DIA", "MARKET"] as const) {
    assert.equal(extractTaiwanReturn(snapshot, fund)?.direction, -1);
    assert.equal(await verifyTaiwanOriginal(root, snapshot, fund), true);
  }
  assert.equal(await verifyTaiwanOriginal(root, snapshot, "TLT"), false);
  assert.equal(await verifyTaiwanOriginal(root, { ...snapshot, cutoff: at }, "SPY"), false);
  await assert.rejects(verifyCollectedSources(root, { ...snapshot, signals: snapshot.signals.slice(1) }), /same delivery/);
  const another = await lagging(root, { at: date + "T12:02:00.000Z" }).run();
  another.signals[0] = snapshot.signals[0];
  await assert.rejects(verifyCollectedSources(root, another), /same delivery/);
  const body = join(root, ".consensus/private-twse-taiex-price/v1/bodies", snapshot.signals[1].twseDated!.apiPrice.sourceHash + ".json");
  await writeFile(body, JSON.stringify("new bytes"));
  assert.equal(await verifyTaiwanOriginal(root, snapshot, "MARKET"), false);
  await assert.rejects(verifyCollectedSources(root, snapshot));
});

test("missing, invalid, too old or mistimed observations cannot trigger the dated path", async t => {
  const root = await temp(t), { source, now } = fixtures();
  const before = await lagging(root).run();
  assert.ok(before.signals.every(s => !s.twseDated));
  await prepareTaiwanClose(root, source, now, 0);
  for (const opts of [{ day: "1151130" }, { noPrice: true }, { at: date + "T14:30:00.000Z" }]) {
    const result = await lagging(root, opts).run();
    assert.ok(result.signals.every(s => !s.twseDated));
  }
  for (const opts of [{ open: "99.99" }, { level: "200.01" }])
    await assert.rejects(lagging(root, opts).run(), TaiwanCloseConflict);
  const exact = await api();
  assert.equal(await resolveTaiwanDated(root, exact, async () => { throw Error(); }, at), exact);
  for (const bad of ["20261301", "20261202", "20261201&key=x", "20261201#fragment"])
    assert.throws(() => validateSourceCitation("https://www.twse.com.tw/indicesReport/MFI94U?response=open_data&date=" + bad));
});

test("dated receipt integrity covers clock, identity, native rows, URL, methodology and daily file", async t => {
  const root = await temp(t), { source, now } = fixtures();
  await prepareTaiwanClose(root, source, now, 0);
  const snapshot = await lagging(root).run();
  for (const mutate of [
    (s: Snapshot["signals"][number]) => { s.source.url = twseURL(TWSE_SERIES[1]); },
    (s: Snapshot["signals"][number]) => { s.source.attribution = "TWSE"; },
    (s: Snapshot["signals"][number]) => { s.source.retrievedAt = at; },
    (s: Snapshot["signals"][number]) => { s.methodology = "another method"; },
    (s: Snapshot["signals"][number]) => { s.twseDated!.total.receivedAt = date + "T04:01:00.000Z"; },
    (s: Snapshot["signals"][number]) => { s.twseDated!.daily.sourceHash = "d".repeat(64); },
  ]) {
    const edit = structuredClone(snapshot);
    mutate(edit.signals[1]);
    assert.throws(() => validateTaiwan(edit.signals[1]));
    assert.equal(await verifyTaiwanOriginal(root, edit, "SPY"), false);
  }
  const forged = structuredClone(snapshot);
  for (const signal of forged.signals) {
    signal.twseDated!.daily.sourceHash = "d".repeat(64);
    Object.assign(signal.source, taiwanDatedIdentity(signal.id, date, signal.twseDated!));
  }
  await assert.rejects(verifyCollectedSources(root, forged), /differ/);
  await rm(path(root));
  await assert.rejects(verifyCollectedSources(root, snapshot), /differ/);
  assert.equal(await verifyTaiwanOriginal(root, snapshot, "QQQ"), false);
});
