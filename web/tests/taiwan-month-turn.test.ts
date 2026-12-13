import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { collectTaiwanForPublication, twseURL, TWSE_SERIES, taiwanMonthSeal, validateTaiwan } from "../lib/consensus/taiwan.ts";
import { extractTaiwanReturn, verifyTaiwanOriginal } from "../lib/consensus/taiwan-originals.ts";
import { matchTaiwanTurn, verifyTaiwanTurn } from "../lib/consensus/taiwan-month-source.ts";
import { inTaiwanWindow, priorTaiwanURL } from "../lib/consensus/taiwan-month-turn.ts";
import { twseSectorUrls } from "../lib/consensus/twse-sector.ts";
import { dailyPoint } from "../lib/consensus/daily-rule-features.ts";
import { observationDigest } from "../lib/consensus/history.ts";
import type { Signal, Snapshot } from "../lib/consensus/types.ts";

const date = "2026-12-01", cutoff = date + "T13:30:00.000Z";
const current = '[{"Date":"1151201","TAIEXTotalReturnIndex":"98.75"}]';
const archive = "日　期,發行量加權股價報酬指數\n1151127,99.80\n1151130,100.00\n";
const table = "日期,指數/報酬指數,收盤指數,漲跌(+/-),漲跌點數,漲跌百分比(%),特殊處理註記\n";
const row = "1151201,發行量加權股價報酬指數,98.75,-,1.25,-1.25,\n";
const daily = table + row;
const timestamp = (hour: number) => date + "T" + String(hour).padStart(2,"0") + ":00:00.000Z";
const doc = (text: string, hour: number) => ({
  text, retrievedAt: timestamp(hour), sha256: createHash("sha256").update(text).digest("hex"),
});
async function fixture(use: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(),"twse-return-turn-"));
  try { await use(root); } finally { await rm(root,{recursive:true,force:true}); }
}
async function capture(root: string, shift = 0, csv = daily) {
  const calls: string[] = [];
  const signals = await collectTaiwanForPublication(async url => {
    calls.push(url);
    if (url === twseURL(TWSE_SERIES[1])) return doc(current,6 + shift);
    if (url === priorTaiwanURL(date)) return doc(archive,7 + shift);
    if (url === twseSectorUrls(date).csv) return doc(csv,8 + shift);
    throw Error("Not a TWSE return file");
  }, () => cutoff, root);
  assert.equal(calls.filter(url => url === twseSectorUrls(date).csv).length, 1);
  return signals.find(s => s.id === "twse-taiex-return")!;
}
function sample(signal: Signal): Snapshot {
  const control: Signal = {...signal, twseMonthStart: undefined, family:"rates", id:"test-rate-control",
    directionalInstruments: ["SPY","MARKET"], scores:{daily:0.2,weekly:null,monthly:null}};
  return {id:cutoff.replace(/[:.]/g,"-"), schemaVersion:1, origin:"prospective", issuedAt:cutoff, cutoff,
    engineVersion:"consensus-rules-2.0.0", signals:[signal, control], catalysts:[], collectionErrors:[], sourcesAttempted:2};
}

test("month archive, sign, index identity, rounded percent and session must all agree", () => {
  assert.deepEqual(matchTaiwanTurn(date,current,archive,daily),
    [{date:"2026-11-30",value:100},{date,value:98.75}]);
  assert.match(priorTaiwanURL("2027-01-04"), /date=20261201$/);
  for (const bad of [archive.replace("1151130","1151030"),archive.replace("1151130","1151127"),
    archive.replace("100.00","99.99"),archive.replace("100.00","100.000"),archive.replace("日　期","日期")])
    assert.throws(() => matchTaiwanTurn(date,current,bad,daily));
  for (const bad of [daily.replace("1151201","1151202"),daily + row,daily.replace("報酬",""),
    daily.replace(",-,",",+,"),daily.replace("-1.25","-1.26"),daily.replace(",1.25,",",1.24,"),
    daily.replace("98.75","98.76"),daily.trimEnd()+"X"])
    assert.throws(() => matchTaiwanTurn(date,current,archive,bad));
  assert.throws(() => matchTaiwanTurn(date,"[]",archive,daily));
  assert.equal(inTaiwanWindow(date,date + "T05:29:59.999Z"),false);
  assert.equal(inTaiwanWindow(date,date + "T05:30:00.000Z"),true);
  assert.equal(inTaiwanWindow(date,date + "T14:30:00.000Z"),false);
  assert.equal(inTaiwanWindow("2026-12-05","2026-12-05T07:00:00.000Z"),false);
});

test("three private receipts reconstruct one reading with a latest clock and refetch-stable digest", () =>
  fixture(async root => {
    const s = await capture(root);
    validateTaiwan(s);
    assert.ok(s.twseMonthStart);
    assert.equal(s.source.retrievedAt,timestamp(8));
    assert.equal(s.source.releasedAt,null);
    assert.match(s.source.attribution!,/Market statistics/);
    assert.equal(extractTaiwanReturn(sample(s),"QQQ")?.direction,-1);
    assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
    assert.equal(await verifyTaiwanOriginal(root,sample(s),"SPY"),true);
    assert.equal(await verifyTaiwanOriginal(root,sample(s),"TLT"),false);
    await assert.rejects(verifyTaiwanTurn(root,s,timestamp(7)),/outside/);
    const revised = await capture(root,1);
    assert.notEqual(revised.source.sha256,s.source.sha256);
    assert.equal(observationDigest(sample(s)),observationDigest(sample(revised)));
    for (const alter of [
      (a:Signal) => { a.twseMonthStart = undefined; },
      (a:Signal) => { a.twseMonthStart!.previous.sourceHash = "0".repeat(64); },
      (a:Signal) => { a.source.retrievedAt = timestamp(7); },
      (a:Signal) => { a.twseMonthStart!.current.receivedAt = timestamp(5); },
      (a:Signal) => { a.id = "twse-taiex-price"; },
      (a:Signal) => { a.source.attribution = ""; },
    ]) {
      const altered = structuredClone(s);
      alter(altered);
      if(altered.twseMonthStart)altered.source.sha256=taiwanMonthSeal(altered.twseMonthStart);
      assert.throws(() => validateTaiwan(altered));
    }
    const fake = structuredClone(s);
    fake.twseMonthStart!.previous.receivedAt=timestamp(6);
    fake.source.sha256=taiwanMonthSeal(fake.twseMonthStart!);
    assert.equal(await verifyTaiwanOriginal(root,sample(fake),"SPY"),false);
    const directory = join(root,".consensus/private-twse-return-daily/v1/bodies");
    await unlink(join(directory,(await readdir(directory))[0]));
    assert.equal(await verifyTaiwanOriginal(root,sample(s),"SPY"),false);
    await assert.rejects(verifyTaiwanTurn(root,s,cutoff));
  }));

test("a conflicting archive confirmation keeps the genuine single observation and no return", () =>
  fixture(async root => {
    const s = await capture(root,0,daily.replace("-1.25","1.25"));
    validateTaiwan(s);
    assert.deepEqual(s.series,[{date,value:98.75}]);
    assert.equal(s.twseMonthStart,undefined);
    assert.equal(extractTaiwanReturn(sample(s),"SPY"),null);
  }));

test("a cross-month directional trial needs its receipt set and stays outside the live vote", () =>
  fixture(async root => {
    const s = await capture(root);
    assert.equal(dailyPoint(sample(s),"fund-taiwan","SPY",date)?.candidate,-1);
    assert.equal(dailyPoint(sample(s),"market-taiwan","MARKET",date)?.candidate,-1);
    assert.equal(dailyPoint(sample(s),"fund-taiwan","TLT",date),null);
    assert.equal(dailyPoint(sample({...s,twseMonthStart:undefined}),"fund-taiwan","SPY",date),null);
    assert.equal(dailyPoint(sample({...s,collectionNote:"retained"}),"fund-taiwan","SPY",date),null);
  }));
