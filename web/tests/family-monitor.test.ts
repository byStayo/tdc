import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OCC_VOLUME_DOCUMENTATION, OCC_VOLUME_SYMBOLS, occVolumeURL } from "../lib/consensus/occ-volume.ts";
import { familyMonitor, privateOptionIntake } from "../lib/consensus/family-monitor.ts";
import { FAMILIES } from "../lib/consensus/registry.ts";
import { INSTRUMENTS, type Snapshot } from "../lib/consensus/types.ts";

const source = readFileSync(new URL("../public/consensus/2026-12-13T01-42-05-980Z.json", import.meta.url), "utf8");
const issue = (): Snapshot => JSON.parse(source);
const counts = () => INSTRUMENTS.filter(i => i !== "MARKET").flatMap(instrument => FAMILIES.map(({ id: family }) =>
  ({ instrument, family, paired:0, directional:0, neutral:0, correct:0, abstained:2 })));

test("one issued scope per family and instrument, including nonvoters and a neutral vote", () => {
  const snapshot = issue();
  const data = counts();
  const row = data.find(x => x.instrument === "IWM" && x.family === "retail")!;
  Object.assign(row,{ paired:2, directional:1, neutral:1, correct:1, abstained:0 });
  const report = familyMonitor(snapshot, data.reverse());
  assert.equal(report.edition,snapshot.id);
  assert.deepEqual(report.scopes.map(r => [r.instrument,r.voting,r.measured]),[
    ["MARKET",3,14],["SPY",3,11],["QQQ",3,11],["IWM",3,10],["DIA",3,10],["TLT",1,6],
  ]);
  assert.equal(report.rows.length,15);
  assert.deepEqual(report.rows.flatMap(r => r.cells.filter(c => c.matchedOptionPair).map(c => c.instrument)),["QQQ","IWM"]);
  for (const { family,cells } of report.rows) {
    assert.deepEqual(cells.map(x => x.instrument),INSTRUMENTS);
    assert.equal(cells[0].replay,null);
    if (family === "social") assert.ok(cells.every(c => c.stage === "current-only" && (c.replay?.paired ?? 0) === 0));
    for (const cell of cells) {
      const vote = snapshot.consensus!.find(c => c.instrument === cell.instrument && c.horizon === "daily")!
        .families.find(r => r.id === family)!;
      assert.equal(cell.stage === "vote",vote.score !== null);
      assert.equal(cell.available,vote.available);
      assert.equal(cell.expected,vote.expected);
      if (cell.instrument !== "MARKET") assert.equal(cell.replay?.paired,
        (family === "retail" && cell.instrument === "IWM") ? 2 : 0);
    }
  }
  assert.deepEqual(report.rows.find(r => r.family === "retail")!.cells[3].replay, { paired:2, directional:1, correct:1 });
  assert.doesNotMatch(JSON.stringify(report),/https?:|price|sha256|retrievedAt|author|participant|holdout|sourceUrl/);
  assert.deepEqual(snapshot,issue());
});

test("an omitted, duplicated, impossible, mis-scoped or archived social pair fails the monitor", () => {
  const data = counts();
  assert.throws(() => familyMonitor(issue(),data.slice(1)),/Incomplete/);
  assert.throws(() => familyMonitor(issue(),[...data.slice(1),data[1]]),/duplicate/);
  for (const patch of [{ correct:1 },{ paired:1 },{ abstained:-1 },{ instrument:"MARKET" },
    { directional:1,paired:1,abstained:1 }]) {
    assert.throws(() => familyMonitor(issue(),[Object.assign({},data[0],patch),...data.slice(1)]),/Invalid eligible/);
  }
  assert.throws(() => familyMonitor(issue(),[{ ...data[0],abstained:1 },...data.slice(1)]),/Inconsistent eligible/);
  const modified = issue();
  const spy = modified.consensus!.find(c => c.instrument === "SPY" && c.horizon === "daily")!;
  spy.families.find(r => r.id === "rates")!.score = 0.421;
  assert.throws(() => familyMonitor(modified,data),/cannot be reproduced/);
});

test("Friday clearing reports stay private and cannot be backdated to a weekend issue", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-family-monitor-"));
  t.after(() => rm(root,{ recursive:true,force:true }));
  const dir = join(root,".consensus/private-occ-volume");
  await mkdir(dir,{ recursive:true,mode:0o700 });
  const day = "2026-12-11", target = "2026-12-14";
  const cutoff = "2026-12-13T01:30:00.000Z", checked = "2026-12-13T03:30:00.000Z";
  const read = (at = cutoff, asOf = checked) => privateOptionIntake(root,target,at,asOf);
  assert.deepEqual(await read(),{ day,status:"missing" });
  const capture = (at:string) => ({ schemaVersion:1,documentation:OCC_VOLUME_DOCUMENTATION,activityDate:day,capturedAt:at,
    reports:OCC_VOLUME_SYMBOLS.map(symbol => ({ symbol,url:occVolumeURL(symbol,day),retrievedAt:at,rows:2,
      sha256:"f".repeat(64),customerCalls:123,customerPuts:456 })) });
  const save = (value: unknown) => writeFile(join(dir,day+".json"),JSON.stringify(value),{ mode:0o600 });
  await save(capture(checked));
  assert.deepEqual(await read(),{ day,status:"after_cutoff" });
  assert.deepEqual(await read(checked),{ day,status:"before_cutoff" });
  assert.deepEqual(await read(cutoff,cutoff),{ day,status:"review" });
  const bad = capture(cutoff);
  bad.reports.pop();
  await save(bad);
  assert.deepEqual(await read(),{ day,status:"review" });
  assert.equal(await read(cutoff,"2026-12-14T14:30:00.000Z"),null);
  assert.equal(await privateOptionIntake(root,null,cutoff,checked),null);
});
