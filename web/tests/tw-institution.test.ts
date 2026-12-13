import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { dailyPoint, dailyReleaseAfter } from "../lib/consensus/daily-rule-features.ts";
import { effectiveStatus, signalScore } from "../lib/consensus/engines/v2.ts";
import { TAIWAN_DATA_AGENCY, TAIWAN_LICENSE_URL, TAIWAN_OPEN_DATA_NOTICE } from "../lib/consensus/taiwan-attribution.ts";
import {
  replaceTwInstitutions, twBondId, twBondSignal, twEquityId, twEquitySignal, twInstitutionInput,
  twInstitutionWindow, validateTwInstitutions,
} from "../lib/consensus/tw-institution-point.ts";
import {
  collectTwInstitutions, loadTwInstitutions, parseTwFutures, parseTwTreasury, verifyTwInstitutionOriginals,
} from "../lib/consensus/tw-institution-source.ts";
import type { Instrument, Signal, Snapshot } from "../lib/consensus/types.ts";

const date = "2026-12-14", from = date + "T10:00:00.000Z", cutoff = date + "T12:45:00.000Z";
const open = date + "T14:30:00.000Z", justBefore = date + "T14:29:59.999Z";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const urls = [
  "https://www.taifex.com.tw/data_gov/taifex_open_data.asp?data_name=MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate",
  "https://www.tpex.org.tw/web/stock/3insti/DAILY_TradE/3itrade_hedge_result.php?l=zh-tw&o=data&se=EW&t=D",
];
const futures = { SPY: { long: 7, short: 2 }, QQQ: { long: 9, short: 8 }, DIA: { long: 1, short: 800 } };
const treasury = { bought: 13, sold: 20 };
const stamp = { retrievedAt: from, sha256: sha("synthetic") };
const equity = () => twEquitySignal(futures, stamp, cutoff);
const bond = () => twBondSignal(treasury, stamp, cutoff);
function snapshot(...signals: Signal[]): Snapshot {
  return { id: "fixture", schemaVersion: 1, engineVersion: "consensus-rules-2.0.0", origin: "prospective",
    signals, issuedAt: cutoff, cutoff, sourcesAttempted: signals.length, catalysts: [], collectionErrors: [] };
}
const input = (scope: Instrument, ...signals: Signal[]) => twInstitutionInput(snapshot(...signals), scope, open);

test("18:00 Taipei is the earliest eligible capture on the exact full US opening day, including DST", () => {
  for (const time of [from, cutoff, justBefore]) assert.deepEqual(twInstitutionWindow(time), { date, from, openAt: open });
  assert.deepEqual(twInstitutionWindow("2026-03-09T10:00:00.000Z"), {
    date: "2026-03-09", from: "2026-03-09T10:00:00.000Z", openAt: "2026-03-09T13:30:00.000Z",
  });
  for (const time of [date + "T09:59:59.999Z", open, "2026-03-09T13:30:00.000Z",
    "2026-12-13T13:00:00.000Z", "2026-11-26T12:00:00.000Z", "2026-11-27T12:00:00.000Z",
    "2027-11-26T11:00:00.000Z", "2029-02-01T12:00:00.000Z", date + "T12:00:00Z"])
    assert.equal(twInstitutionWindow(time), null, time);
  assert.throws(() => twEquitySignal(futures, { ...stamp, retrievedAt: "2026-12-11T12:00:00.000Z" }, cutoff));
  assert.throws(() => twBondSignal(treasury, { ...stamp, retrievedAt: open }, cutoff));
});

test("contract signs, equal-direction balance and separate proprietary flow never give public scores", () => {
  const rows = [equity(), bond()];
  validateTwInstitutions(rows, cutoff);
  assert.deepEqual(rows[0].metrics.map(m => m.value), [7,2,5,9,8,1,1,800,-799]);
  assert.deepEqual(rows[0].series, [{ date, value: 1 }]);
  assert.deepEqual(rows[1].metrics.map(m => m.value), [13,20,-7]);
  for (const scope of ["MARKET","SPY","QQQ","IWM","DIA","TLT"] as const) {
    const row = scope === "TLT" ? rows[1] : rows[0];
    const candidate = scope === "TLT" || scope === "DIA" ? -1 : 1;
    assert.deepEqual(input(scope, ...rows), { sourceDate: date, observedThrough: from, candidate,
      anchor: row.id, inputs: [row.id] });
    assert.equal(effectiveStatus(row, justBefore), "available");
    assert.equal(effectiveStatus(row, open), "stale");
    assert.equal(row.source.releasedAt, null);
    for (const credit of [TAIWAN_DATA_AGENCY, "2026", TAIWAN_OPEN_DATA_NOTICE, TAIWAN_LICENSE_URL,
      scope === "TLT" ? "11856" : "11596"]) assert.ok(row.source.attribution.includes(credit));
    for (const horizon of ["daily","weekly","monthly"] as const)
      assert.equal(signalScore(row, scope, horizon), null);
  }
  assert.equal(input("IWM", bond()), null);
  assert.equal(input("TLT", equity()), null);
  const flat = twEquitySignal({ ...futures, SPY: {long: 3, short: 3} }, stamp, cutoff);
  assert.equal(input("SPY", flat)?.candidate, 0);
  assert.equal(input("MARKET", flat)?.candidate, 0);
  assert.equal(input("IWM", flat)?.candidate, 0);
  assert.equal(input("TLT", twBondSignal({bought: 0, sold: 0}, stamp, cutoff))?.candidate, 0);
  assert.equal(twInstitutionInput({...snapshot(...rows), issuedAt: open}, "SPY", open), null);
  assert.equal(twInstitutionInput(snapshot(...rows), "SPY", "2026-12-15T14:30:00.000Z"), null);
  const updated = replaceTwInstitutions(snapshot(...rows), [bond()]);
  assert.equal(updated.sourcesAttempted, 4);
  assert.deepEqual(updated.signals.map(s => s.id), [twBondId]);
  assert.equal(input("SPY", ...updated.signals), null);
  assert.throws(() => replaceTwInstitutions(updated, [{...bond(), id: "wrong"}]));
});

test("different units, scopes, release stamps, duplicate aliases and altered totals fail closed", () => {
  for (const make of [equity,bond]) {
    const scope = make().id === twEquityId ? "DIA" : "TLT";
    const change: ((s: Signal) => void)[] = [
      s => { s.id = "another"; }, s => { s.family = "international"; }, s => { s.directionalInstruments = [scope]; },
      s => { s.scores.daily = 0; }, s => { s.status = "stale"; }, s => { s.instruments.push("MARKET"); },
      s => { s.source.observedAt = "2026-12-11"; }, s => { s.source.url += "?query"; },
      s => { s.source.sha256 = "0".repeat(64); }, s => { s.source.attribution = ""; },
      s => { s.source.releasedAt = from; }, s => { s.source.retrievedAt = justBefore; },
      s => { s.metrics[0].value = 1.25; }, s => { s.metrics[2].value++; }, s => { s.metrics.pop(); },
      s => { s.metrics[0].unit = "$"; }, s => { s.metrics.reverse(); }, s => { s.series[0].value++; },
      s => { s.staleAfterDays = 1; },
    ];
    for (const mutate of change) {
      const row = make();
      mutate(row);
      assert.throws(() => validateTwInstitutions([row], cutoff));
      assert.equal(input(scope, row), null);
    }
    assert.throws(() => validateTwInstitutions([make(), make()], cutoff));
    assert.equal(input(scope, make(), make()), null);
  }
});

test("nonweekly trials use the opening date and each proper scope, with no fallback for the weekly slot", () => {
  const target = "2026-12-15", at = target + "T12:00:00.000Z";
  const current = { ...stamp, retrievedAt: at };
  const control: Signal = {
    id: "synthetic-control", family: "rates", title: "Test", shortLabel: "Test", unit: "test",
    instruments: ["MARKET","SPY","QQQ","IWM","DIA","TLT"], scores: {daily: 0.1, weekly: null, monthly: null},
    status: "available", summary: "Test", methodology: "Test", limitation: "Test", metrics: [],
    series: [{date, value: 1}], staleAfterDays: 4,
    source: {name: "Test", url: "https://example.org/fixture", observedAt: date, releasedAt: null,
      retrievedAt: from, sha256: sha("control"), attribution: "Test", usage: "Test", frequency: "daily"},
  };
  const edition = {...snapshot(control, twEquitySignal(futures,current,at), twBondSignal(treasury,current,at)),
    cutoff: at, issuedAt: at};
  for (const fund of ["MARKET","SPY","QQQ","IWM","DIA","TLT"] as const) {
    const rule = fund === "TLT" ? "bond-managers" : fund === "MARKET" ? "market-managers" : "fund-managers";
    const point = dailyPoint(edition, rule, fund, target);
    assert.ok(point);
    assert.equal(point.anchor, fund === "TLT" ? twBondId : twEquityId);
    assert.equal(point.sourceDate, target);
    assert.equal(point.candidate, fund === "DIA" || fund === "TLT" ? -1 : 1);
    assert.equal(dailyReleaseAfter(edition, point, cutoff), true);
    assert.equal(dailyReleaseAfter(edition, point, target + "T00:00:00.000Z"), false);
    assert.equal(dailyPoint(snapshot(control,equity(),bond()), rule, fund, date), null);
  }
});

// Native column names and quoting. Only synthetic quantities are used.
const futureHeader = "日期,商品名稱,身份別,多方交易口數,多方交易契約金額(千元),空方交易口數,空方交易契約金額(千元),多空交易口數淨額,多空交易契約金額淨額(千元),多方未平倉口數,多方未平倉契約金額(千元),空方未平倉口數,空方未平倉契約金額(千元),多空未平倉口數淨額,多空未平倉契約金額淨額(千元)";
const dealerHeader = "資料日期,代號,名稱,外資及陸資不含外資自營商買進股數,外資及陸資不含外資自營商賣出股數,外資及陸資不含外資自營商買賣超股數,外資自營商買進股數,外資自營商賣出股數,外資自營商買賣超股數,外資及陸資買進股數,外資及陸資賣出股數,外資及陸資買賣超股數,投信買進股數,投信賣出股數,投信買賣超股數,自營商自行買賣買進股數,自營商自行買賣賣出股數,自營商自行買賣買賣超股數,自營商避險買進股數,自營商避險賣出股數,自營商避險買賣超股數,自營商買進股數,自營商賣出股數,自營商買賣超股數,三大法人買賣超股數合計";
const futureLines = ["臺股期貨","ETF期貨","美國標普500期貨","美國那斯達克100期貨","美國道瓊期貨"].flatMap((contract, i) =>
  ["自營商", "投信", "外資及陸資"].map((group, j) => {
    const long = j === 2 ? [2,3,7,9,1][i] : 1, short = j === 2 ? [2,3,2,8,800][i] : 100;
    // Open lots have the opposite direction. Cash is independently rounded.
    return ["20261214",contract,group,long,1000,short,1200,long-short,-201,3,300,9,900,-6,-600].join(",");
  }));
const futuresFile = "\uFEFF" + [futureHeader,...futureLines].join("\r\n") + "\r\n";
const dealerLine = (code: string, name: string) => '"' + ["1151214",code,name,40,20,20,5,2,3,45,22,23,
  12,1,11,13,20,-7,400,0,400,413,20,393,424].join('","') + '"';
const dealerFile = [dealerHeader, dealerLine("00687B","國泰20年美債"), dealerLine("00679B","元大美債20年")].join("\r\n") + "\r\n";

test("exact daily CSV schemas, contract groups, ROC calendar, two-level share totals and signed lot identities", () => {
  assert.deepEqual(parseTwFutures(futuresFile, date), futures);
  assert.deepEqual(parseTwTreasury(dealerFile, date), treasury);
  for (const data of [
    futuresFile.replace("20261214","20261211"), futuresFile.replace("多方交易口數","多方交易金額"),
    futuresFile.replace("自營商","外資及陸資"), futuresFile.replaceAll("美國道瓊期貨","其他期貨"),
    futuresFile.replace("-201","-202"), futuresFile.replace("3,300,9,900,-6","3,300,9,900,-8"),
    futuresFile.replace("1200,-99","1200,-100"), futuresFile.replace("1200,-99","1200,-99.0"),
    futuresFile + futureLines[0] + "\n", futuresFile.replace(futureLines[2] + "\r\n",""),
    futuresFile.replace("1,1000,100","1,1000,100,2"),
  ]) assert.throws(() => parseTwFutures(data, date));
  for (const data of [
    dealerFile.replace("1151214","1151211"), dealerFile.replace("買進股數","買進金額"),
    dealerFile.replace("00679B","00687B"), dealerFile.replace("00679B","00679C"), dealerFile.replace("元大美債20年","其他"),
    dealerFile.replace('"13"','"13.0"'), dealerFile.replace('"-7"','"-8"'), dealerFile.replace('"424"','"427"'),
    dealerFile.replace('"393"','"394"'), dealerFile.replace('"45","22","23"','"46","23","23"'),
    dealerFile.replace('"13","20","-7"','"14","21","-7"'), dealerFile.replace('"424"','"424","1"'),
    dealerFile.replace('"00679B"', '00679B'), dealerFile.slice(0,-2),
  ]) assert.throws(() => parseTwTreasury(data, date));
});

async function sandbox(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "tw-institution-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(cutoff) });
  return root;
}
const path = (root: string, provider: string) =>
  join(root, ".consensus", "private-tw-institutions", "v1", provider + "-" + date + ".json");
function response(i: number, body: BodyInit = i === 0 ? futuresFile : dealerFile, headers = {}) {
  return new Response(body, { headers: { "Content-Type": i === 0 ? "application/x-msdownload" :
    "application/csv;charset=utf-8", Date: new Date().toUTCString(), ...headers } });
}

test("independent delivery, incremental retry, immutable originals, subset verification and expiry", async t => {
  const root = await sandbox(t);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.ok(urls.includes(url));
    calls.push(url);
    if (url === urls[1] && calls.filter(u => u === urls[1]).length === 1)
      return new Response("not ready", {status: 503});
    return response(urls.indexOf(url));
  });
  const first = await collectTwInstitutions(root);
  assert.equal(first.taifex.status, "checked");
  assert.equal(first.tpex.status, "unavailable");
  const original = await loadTwInstitutions(root, cutoff);
  assert.deepEqual(original.map(s => s.id), [twEquityId]);
  await verifyTwInstitutionOriginals(root, original, cutoff);
  const after = date + "T12:46:00.000Z";
  t.mock.timers.setTime(Date.parse(after));
  const next = await collectTwInstitutions(root);
  assert.equal(next.taifex.requests, 0);
  assert.equal(next.tpex.status, "checked");
  const both = await loadTwInstitutions(root, after);
  assert.deepEqual(both.map(s => s.source.retrievedAt), [cutoff, after]);
  assert.deepEqual(original, await loadTwInstitutions(root, cutoff));
  await verifyTwInstitutionOriginals(root, both, after);
  await assert.rejects(verifyTwInstitutionOriginals(root, both, cutoff));
  assert.deepEqual(await loadTwInstitutions(root, open), []);
  assert.deepEqual(await loadTwInstitutions(root, "2026-12-15T13:00:00.000Z"), []);
  const f = path(root, "taifex"), raw = await readFile(f, "utf8"), receipt = JSON.parse(raw);
  assert.equal(receipt.capture.bodySha256, sha(futuresFile));
  assert.equal(receipt.sha256, both[0].source.sha256);
  assert.equal((await stat(f)).mode & 0o077, 0);
  await collectTwInstitutions(root);
  assert.equal(await readFile(f, "utf8"), raw);
  for (const alter of [
    (c: Record<string,unknown>) => { c.provider = "tpex"; },
    (c: Record<string,unknown>) => { c.url = urls[1]; },
    (c: Record<string,unknown>) => { c.bodySha256 = sha("changed"); },
    (c: Record<string,unknown>) => { c.serverDate = new Date(Date.parse(from)-1000).toUTCString(); },
    (c: Record<string,unknown>) => { c.requestedAt = "2026-12-14T12:44:40.000Z"; },
  ]) {
    const broken = JSON.parse(raw);
    alter(broken.capture);
    broken.sha256 = sha(JSON.stringify(broken.capture));
    await writeFile(f, JSON.stringify(broken, null, 2) + "\n");
    assert.deepEqual(await loadTwInstitutions(root, after), [both[1]]);
    await verifyTwInstitutionOriginals(root, [both[1]], after);
    await assert.rejects(verifyTwInstitutionOriginals(root, both, after));
  }
  await writeFile(f, raw);
  await chmod(f, 0o644);
  assert.deepEqual(await loadTwInstitutions(root, after), [both[1]]);
  t.mock.timers.setTime(Date.parse(open));
  assert.equal((await collectTwInstitutions(root)).taifex.status, "outside-window");
  assert.deepEqual(calls.sort(), [urls[0],urls[1],urls[1]].sort());
});

test("stale, partial, over-limit, invalid UTF-8 and mistimed responses never create receipts", async t => {
  const root = await sandbox(t);
  let mode = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const i = urls.indexOf(url), body = i === 0 ? futuresFile : dealerFile;
    switch (mode) {
      case 0: return response(i, body.replaceAll("1214","1211"));
      case 1: return response(i, new Uint8Array(i === 0 ? 32_769 : 524_289));
      case 2: return response(i, body, { "Content-Range": "bytes 0-120/10000" });
      case 3: return response(i, new Uint8Array([0x80]));
      case 4: return response(i, body, { "Content-Type": "text/html" });
      case 5: return response(i, body, { Date: "Mon, 14 Dec 2026 12:46:00 GMT" });
      case 6: return response(i, body, { Date: "Mon, 14 Dec 2026 12:39:59 GMT" });
      case 7: t.mock.timers.setTime(Date.parse(open)); return response(i);
      default: throw Error("Unexpected request");
    }
  });
  for (mode = 0; mode <= 7; mode++) {
    const result = await collectTwInstitutions(root);
    assert.equal(result.taifex.status, "unavailable");
    assert.equal(result.tpex.status, "unavailable");
    assert.deepEqual(await loadTwInstitutions(root, cutoff), []);
  }
  await assert.rejects(stat(path(root, "taifex")), {code:"ENOENT"});
  await assert.rejects(stat(path(root, "tpex")), {code:"ENOENT"});
});

test("a failed equity packet preserves a separately verified 00679B, without borrowing another fund's data", async t => {
  const root = await sandbox(t);
  t.mock.method(globalThis, "fetch", async (url: string) => url === urls[0] ?
    response(0, futuresFile.replace("自營商","投信")) : response(1));
  const result = await collectTwInstitutions(root);
  assert.equal(result.taifex.status, "unavailable");
  assert.equal(result.tpex.status, "checked");
  const rows = await loadTwInstitutions(root, cutoff);
  assert.deepEqual(rows.map(s => s.id), [twBondId]);
  assert.equal(input("TLT", ...rows)?.candidate, -1);
  assert.equal(input("IWM", ...rows), null);
  const forged = [{...rows[0], source: {...rows[0].source, sha256: sha("different")}}];
  await assert.rejects(verifyTwInstitutionOriginals(root, forged, cutoff));
  await verifyTwInstitutionOriginals(root, rows, cutoff);
});
