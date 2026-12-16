import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { calculateConsensus, effectiveStatus, signalScore } from "../lib/consensus/engines/v2.ts";
import { validateSnapshot, verifyCollectedSources } from "../lib/consensus/history.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { TAIWAN_DATA_AGENCY, TAIWAN_LICENSE_URL, TAIWAN_OPEN_DATA_NOTICE } from "../lib/consensus/taiwan-attribution.ts";
import { marginWindow, replaceTwMargins, validateTwMargins, type MarginMarket } from "../lib/consensus/tw-margin-point.ts";
import { collectTwMargins, loadTwMargins, parseMarginReport, verifyTwMarginOriginals } from "../lib/consensus/tw-margin-source.ts";
import { HORIZONS, INSTRUMENTS, type Signal, type Snapshot } from "../lib/consensus/types.ts";

const evening = "2026-12-15T00:25:00.000Z", cutoff = "2026-12-15T12:46:00.000Z";
const opening = "2026-12-15T14:30:00.000Z";
const [equity, bond] = ["https://www.twse.com.tw/exchangeReport/MI_MARGN?response=open_data&selectType=ALL",
  "https://www.tpex.org.tw/web/stock/margin_trading/margin_balance/margin_bal_result.php?l=zh-tw&o=data"];
const row = (values: (number | string)[]) => '"' + values.join('","') + '"\r\n';
const eq = "股票代號,股票名稱,融資買進,融資賣出,融資現金償還,融資前日餘額,融資今日餘額,融資限額,融券買進,融券賣出,融券現券償還,融券前日餘額,融券今日餘額,融券限額,資券互抵,註記\r\n" +
  row(["00646","元大S&P500","","","",40,40,500,"","","",3,3,500,""," "]) +
  row(["00662","富邦NASDAQ",2,7,"",25,20,1000,1,4,1,2,4,1000,""," "]) +
  row(["00668","國泰美國道瓊",2,0,1,50,51,250,"","","","","",250,""," "]);
const debt = "資料日期,代號,名稱,前資餘額,資買,資賣,現償,資餘額,資屬證金,資使用率,資限額,前券餘額,券賣,券買,券償,券餘額,券屬證金,券使用率,券限額,資券相抵,備註\n" +
  row([1151215,"00679B","元大美債20年",75,4,2,1,76,0,"0.15",600,5,6,3,1,7,0,"0.0",600,0,""]);
function disposition(market: MarginMarket, day = "15") {
  return 'attachment; filename="' + (market === "twse" ? "MI_MARGN_ALL_202612" : "RSTA3106_11512") + day + '.csv"';
}
const parse = (which: MarginMarket, raw: string, day = "15") => parseMarginReport(which, disposition(which, day), raw);
function draft(signals: Signal[], time = cutoff): Snapshot {
  return { schemaVersion: 1, engineVersion: "consensus-rules-2.0.0", origin: "prospective", signals, catalysts: [],
    issuedAt: time, cutoff: time, id: time.replace(/[:.]/g,"-"), sourcesAttempted: 2, collectionErrors: [] };
}
async function workspace(t: TestContext, time = cutoff) {
  const root = await mkdtemp(join(tmpdir(), "tw-margin-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(time) });
  return root;
}
function sample(url: string, day = "15", headers = {}, status = 200) {
  assert.ok(url === equity || url === bond);
  const body = url === equity ? eq : debt.replace("1151215","11512"+day);
  return new Response(body, { status, headers: {
    "Content-Type": url === equity ? "text/csv;charset=utf-8" : "application/csv;charset=utf-8",
    "Content-Disposition": disposition(url === equity ? "twse" : "tpex", day),
    Date: new Date().toUTCString(), ...headers,
  } });
}

test("the US bell ends the exact eligibility window and a prior-day file requires delivery after the close", () => {
  assert.deepEqual(marginWindow(evening), { from: "2026-12-14T21:00:00.000Z", allowed: ["2026-12-14"], openAt: opening });
  assert.deepEqual(marginWindow(cutoff)?.allowed, ["2026-12-15", "2026-12-14"]);
  assert.equal(marginWindow(opening), null);
  assert.equal(marginWindow("2026-12-15T14:30:00Z"), null);
  assert.equal(marginWindow("2026-11-27T18:00:00.000Z")?.openAt, "2026-11-30T14:30:00.000Z");
  assert.equal(marginWindow("2026-03-09T12:00:00.000Z")?.openAt, "2026-03-09T13:30:00.000Z");
});
test("both native CSV layouts reconcile the two explicit financing balances without imputing missing balances", () => {
  assert.deepEqual([...parse("twse", "\uFEFF"+eq).balances], [
    ["SPY",{ previous: 40, current: 40 }], ["QQQ",{ previous: 25, current: 20 }], ["DIA",{ previous: 50, current: 51 }],
  ]);
  assert.deepEqual([...parse("tpex",debt).balances], [["TLT",{ previous: 75, current: 76 }]]);
  for (const invalid of [eq.replace("融資買進","融資賣出"), eq.replace("00668","00668K"),eq.replace("元大S&P500","其他基金"),
    eq.replace('"40"','""'), eq.replace('"25"','"26"'), eq.replace('"25"','"025"'), eq.replace('"40"','"-40"'),
    eq.replace('"7"','"7.0"'),eq.replace('"2","4","1000"','"2","3","1000"'),
    eq + eq.split("\n")[1] + "\n", eq.slice(0,-2), eq.replace("00646","00662")]) assert.throws(() => parse("twse",invalid));
  for (const invalid of [debt.replace("1151215","1151214"), debt.replace("00679B","00679C"),
    debt.replace('"76"','"75"'),debt.replace('"5","6"','"4","6"'),debt.replace('"76"','""'),
    debt+row([1151214,"00987","A",1,0,0,0,1,0,1,0,0,0,0,0,0,0,0,0,0,""])]) assert.throws(() => parse("tpex",invalid));
  for (const name of ["",disposition("tpex"),disposition("twse","00"),disposition("twse")+".bak"])
    assert.throws(() => parseMarginReport("twse",name,eq));
  assert.throws(() => validateSourceCitation("https://data.gov.tw/dataset/11680?x=1"));
  assert.throws(() => validateSourceCitation("https://data.gov.tw/dataset/11388"));
});
test("private collection reuses the first receipt and reconstructs all cited readings during publication without votes", async t => {
  const root = await workspace(t);
  const fetcher = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.credentials, "omit"); assert.equal(init.redirect, "error");
    return sample(url);
  });
  assert.deepEqual((await collectTwMargins(root)).map(r => r.status), ["checked","checked"]);
  assert.deepEqual((await collectTwMargins(root)).map(r => r.requests), [0,0]);
  const signals = await loadTwMargins(root, cutoff);
  const packet = draft(signals);
  assert.deepEqual(signals.map(s => [s.instruments,s.series[0].value]), [[["SPY"],0],[["QQQ"],-20],[["DIA"],2],[["TLT"],1.3333]]);
  validateSnapshot(packet);
  await verifyCollectedSources(root, packet);
  assert.equal(fetcher.mock.callCount(), 2);
  assert.equal(replaceTwMargins(packet, []).signals.length,0);
  for (const s of signals) {
    assert.equal(s.source.releasedAt,null);
    for (const credit of [TAIWAN_LICENSE_URL, TAIWAN_OPEN_DATA_NOTICE, TAIWAN_DATA_AGENCY]) assert.ok(s.source.attribution.includes(credit));
    assert.equal(effectiveStatus(s,opening),"stale");
    for (const h of HORIZONS) for (const f of INSTRUMENTS) assert.equal(signalScore(s,f,h),null);
  }
  for (const f of INSTRUMENTS) for (const h of HORIZONS) {
    const result = calculateConsensus(signals, f, h, cutoff);
    assert.equal(result.directionalCoverage,0);
    assert.equal(result.coverage, f === "MARKET" || f === "IWM" ? 0 : 1/15);
  }
  assert.throws(() => validateTwMargins(signals.slice(1),cutoff));
  assert.throws(() => validateTwMargins(signals,opening));
  for (const change of [
    (s: Signal) => s.instruments.push("IWM"), (s: Signal) => s.scores.daily = -1,
    (s: Signal) => s.source.sha256 = "a".repeat(64), (s: Signal) => s.metrics[0].value++,
    (s: Signal) => s.source.url = "https://data.gov.tw/dataset/11387", (s: Signal) => s.source.attribution = "",
    (s: Signal) => s.id = "other", (s: Signal) => s.series[0].value++,
  ]) {
    const copy = structuredClone(signals);
    change(copy[1]);
    assert.throws(() => validateTwMargins(copy,cutoff));
  }
  const fabricated = structuredClone(signals);
  fabricated[3].source.sha256 = "b".repeat(64);
  await assert.rejects(verifyCollectedSources(root,draft(fabricated)));
  await assert.rejects(verifyCollectedSources(root,{ ...packet, issuedAt: opening }));
  assert.deepEqual(await loadTwMargins(root,opening), []);
  assert.deepEqual(await loadTwMargins(root,"2026-12-15T23:52:00.000Z"), []);
});
test("a later edition uses the freshest dated file in hand at cutoff and never falls back on a damaged receipt", async t => {
  const root = await workspace(t, evening);
  t.mock.method(globalThis,"fetch",async (url: string) => sample(url,new Date().toISOString() === evening ? "14" : "15"));
  await collectTwMargins(root);
  const prior = await loadTwMargins(root,evening);
  assert.equal(prior.length,4);
  t.mock.timers.setTime(Date.parse(cutoff));
  await collectTwMargins(root);
  assert.deepEqual(await loadTwMargins(root,evening),prior);
  const latest = await loadTwMargins(root,cutoff);
  assert.ok(latest.length === 4 && latest.every(s => s.source.observedAt === "2026-12-15"));
  await assert.rejects(verifyTwMarginOriginals(root,prior,cutoff));
  await verifyTwMarginOriginals(root,prior,evening);
  const file = join(root,".consensus/private-tw-margin/v1/twse-2026-12-15.json");
  assert.equal((await stat(file)).mode & 0o077,0);
  await chmod(file,0o644);
  assert.deepEqual(await loadTwMargins(root,cutoff),latest.slice(3));
  await chmod(file,0o600);
  const original = await readFile(file,"utf8");
  await writeFile(file,original.replace("00646","00645"));
  assert.deepEqual(await loadTwMargins(root,cutoff),latest.slice(3));
  await assert.rejects(verifyTwMarginOriginals(root,latest,cutoff));
  assert.deepEqual((await collectTwMargins(root)).map(r=>r.status),["unavailable","checked"]);
  assert.notEqual(await readFile(file,"utf8"),original);
});
test("rate limits, partial transfers, invalid dates and ambiguous sessions cannot be silently promoted", async t => {
  const root = await workspace(t);
  let attempt = 0;
  t.mock.method(globalThis,"fetch",async (url: string) => {
    if (url === bond) return sample(url);
    return [() => sample(url,"15",{},429), () => sample(url,"15",{},206), () => sample(url,"16"),
      () => sample(url,"15",{"Content-Disposition": ""}), () => sample(url,"15",{"Date": "Tue, 15 Dec 2026 12:47:00 GMT"}),
      () => sample(url,"15",{"Content-Type":"text/html"}), () => sample(url,"15",{"Content-Range":"bytes 0-99/60000"})][attempt++]();
  });
  for (let i=0; i<7; i++) {
    const [twse,tpex] = await collectTwMargins(root);
    assert.equal(twse.status,"unavailable"); assert.equal(twse.requests,1);
    assert.equal(tpex.status,"checked");
    assert.equal((await loadTwMargins(root,cutoff)).length,1);
  }
});
