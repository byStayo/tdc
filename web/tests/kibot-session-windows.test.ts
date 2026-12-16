import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { durableJSON } from "../lib/publication-storage.ts";
import { digest } from "../lib/consensus/history.ts";
import { collectKibotDailyTargets } from "../lib/consensus/kibot-daily-targets.ts";
import { collectKibotPrices, kibotRequestWindows } from "../lib/consensus/kibot.ts";
import { collectResearchPrices } from "../lib/consensus/research-price-capture.ts";

const days = ["2026-12-04","2026-12-07"];
const cutoff = "2026-12-08T12:30:00.000Z";
const issue = days.map(day => ({ issuedAt: day + "T13:00:00.000Z" }));
const row = (day: string) => day + ",100,104,96,103,400\n";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function service(requests: string[]) {
  return async(input: string | URL | Request) => {
    const params = new URL(String(input)).searchParams;
    const day = params.get("startdate")!;
    assert.equal(day, params.get("enddate"));
    requests.push(day);
    return new Response(row(day));
  };
}

test("weekly request planning keeps pre-change ranges intact and never treats Sunday as Monday", () => {
  const former = ["2026-11-25","2026-11-27","2026-11-30","2026-12-04"];
  assert.deepEqual(kibotRequestWindows([...former,days[1],"2026-12-11","2026-12-14","2027-01-19"]),
    [former,[days[1],"2026-12-11"],["2026-12-14"],["2027-01-19"]]);
  for (const invalid of [[days[0],days[0]],[...days].reverse(),["2026-12-06"],["2026-12-05"],["2026-11-31"],["bad"]])
    assert.throws(() => kibotRequestWindows(invalid), /trading dates/);
});

test("a late fund in the last range stops collection before reading old prices", async () => {
  const sessions = ["2026-11-25","2026-12-07","2026-12-14","2026-12-15"];
  const editions = sessions.map(session => ({ issuedAt:session+"T13:00:00.000Z" }));
  const latest = "2026-12-16T05:10:00.000Z";
  const symbols = ["SPY","QQQ","IWM","DIA","TLT"];
  for (const late of ["SPY","TLT"]) {
    const seen:string[] = [];
    await assert.rejects(collectKibotDailyTargets(sessions[0],latest,editions,async input => {
      const query = new URL(String(input)).searchParams;
      const fund = query.get("symbol")!;
      assert.equal(query.get("startdate"),"12/14/2026");
      assert.equal(query.get("enddate"),"12/15/2026");
      seen.push(fund);
      return new Response(row("12/14/2026")+(fund===late?"":row("12/15/2026")));
    }), new RegExp(late+".*missing session 2026-12-15"));
    assert.deepEqual(seen, symbols.slice(0,symbols.indexOf(late)+1));
  }
});

test("a valid new range never hides a missing earlier date", async () => {
  const seen:string[]=[];
  await assert.rejects(collectKibotDailyTargets(days[0],cutoff,issue,async input => {
    const date=new URL(String(input)).searchParams.get("startdate")!;
    seen.push(date);
    return new Response(row("12/07/2026"));
  }),/missing session 2026-12-04/);
  assert.deepEqual(seen, [...Array(5).fill("12/07/2026"),"12/04/2026"]);
});

test("both private collectors retain all five exact calendars and bind block digests to dates", async () => {
  const requests: string[] = [];
  const fetcher = service(requests);
  const targets = await collectKibotDailyTargets(days[0],cutoff,issue,fetcher);
  const all = await collectKibotPrices(days[0],cutoff,fetcher);
  const us = ["12/04/2026","12/07/2026"];
  assert.deepEqual(requests,[...Array(5).fill(us[1]),...Array(5).fill(us[0]),...Array(5).fill(us).flat()]);
  assert.deepEqual(targets.evidence,all.evidence);
  assert.deepEqual(targets.hashes,all.hashes);
  assert.equal(targets.evidence.length,5);
  const receipts = days.map((d,i) => ({ from:d, through:d, sha256:hash(row(us[i])) }));
  for (const e of all.evidence) {
    assert.deepEqual(e.sessions.map(bar => bar.session), days);
    assert.deepEqual(e.expectedSessions,days);
    assert.deepEqual(targets.requests[e.instrument],receipts);
    assert.equal(all.hashes[e.instrument],hash(JSON.stringify(receipts)));
  }
  await assert.rejects(collectKibotPrices(days[0],cutoff,async () =>
    new Response(row(us[0])+row("12/06/2026"))),/outside an exchange session/);
  await assert.rejects(collectKibotDailyTargets(days[0],cutoff,issue,async () => new Response(row(us[0]))),/missing session/);
});

test("new blocks replay offline and a damaged prior annual capture cannot be masked by valid blocks", async t => {
  const root = await mkdtemp(resolve(tmpdir(),"kibot-weekend-"));
  t.after(() => rm(root,{ recursive:true,force:true }));
  const seen: string[] = [];
  const options = { reviewedExchangeCalendar:true,fetcher:service(seen) };
  const fresh = await collectResearchPrices(root,"QQQ",days,options);
  assert.equal(fresh.length,2);
  const replay = () => collectResearchPrices(root,"QQQ",days,{ ...options,cachedOnly:true });
  assert.deepEqual(await replay(),fresh);
  assert.deepEqual(seen,["12/04/2026","12/07/2026"]);
  await assert.rejects(collectResearchPrices(root,"QQQ",days,{ ...options,cachedOnly:true,productionRoot:root }), /subscriber/);
  const file = resolve(root,"QQQ-2026-2026-12-04-2026-12-07-raw.json");
  const sessions = fresh.flatMap(r => r.sessions);
  const older = { ...fresh[0],through:days[1],sessions,priceDigest:digest(sessions) };
  await durableJSON(file,older,true);
  assert.deepEqual(await replay(),[older]);
  await durableJSON(file,{...older,priceDigest:"0".repeat(64)});
  await assert.rejects(replay(),/differ from/);
  await durableJSON(file,null);
  await assert.rejects(replay(),/Invalid private price block/);
});
