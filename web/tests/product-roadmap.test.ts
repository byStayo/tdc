import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {asIssuedSignals} from "../lib/consensus/as-issued.ts";
import { effectiveStatus, signalScore } from "../lib/consensus/engines/v2.ts";
import { verifyPublicationTree } from "../lib/consensus/history.ts";
import type { Snapshot } from "../lib/consensus/types.ts";
import { connectionProductStatus } from "../scripts/connection-product-status.ts";
import { compareFamilies } from "../lib/consensus/family-comparison.ts";
import { HORIZONS, INSTRUMENTS } from "../lib/consensus/types.ts";
import { editionDays, familyStage, productRoadmap, issuedSessionCheck } from "../scripts/product-roadmap.ts";

test("a neutral vote counts, an observation alone does not, and missing inputs cannot vote", () => {
  assert.equal(familyStage({ available: 1, score: 0 }), "voting");
  assert.equal(familyStage({ available: 2, score: null }), "context");
  assert.equal(familyStage({ available: 0, score: null }), "missing");
  assert.throws(() => familyStage({ available: 0, score: -1 }));
  assert.throws(() => familyStage({ available: 1, score: Number.NaN }));
});

test("history uses the last issue of 14 New York publication days and excludes future and other-engine editions", () => {
  const issue = (issuedAt: string, engineVersion = "same") => ({ issuedAt, engineVersion, id: issuedAt } as Snapshot);
  const earlier = Array.from({ length: 14 }, (_, i) => issue(new Date(Date.UTC(2026, 10, i + 1, 18)).toISOString()));
  const late = issue("2026-11-15T03:59:00.000Z"); // Still November 14 in New York.
  const current = issue("2026-11-18T13:00:00.000Z");
  const days = editionDays([current, late, ...earlier, issue("2026-11-17T13:00:00.000Z", "old"),
    issue("2026-11-18T14:00:00.000Z")], current);
  assert.deepEqual(days, [...earlier.slice(1, -1), late, current]);
  assert.throws(() => editionDays(earlier, current));
});

test("the roadmap reconciles every view to the published votes and evaluated outcomes", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const { current, snapshots } = await verifyPublicationTree(root);
  const product = await connectionProductStatus(root, current, snapshots);
  const inputs = current.signals.map(s => ({ id: s.id, status: effectiveStatus(s, current.cutoff),
    providerLabel: s.source.name === "Not connected" ? null : s.source.name }));
  const views = current.consensus!.map(v => ({ ...v, families: v.families.map(f => ({ ...f,
    contributors: asIssuedSignals(current,v.instrument,v.horizon).flatMap((s, i) => {
      const score = signalScore(s, v.instrument, v.horizon);
      return s.family === f.id && inputs[i].status === "available" && score !== null ? [{ signal: s.id, score }] : [];
    }),
  })) }));
  const roadmap = await productRoadmap(root, current, snapshots, inputs, views, product);
  assert.equal(roadmap.views.length, 18);
  for (const horizon of HORIZONS) {
    const { scopes, rows } = compareFamilies({
      views: roadmap.views.toReversed().map(v => ({ ...v, families: v.instrument === "TLT" ? v.families.toReversed() : v.families })),
      dailyRules: roadmap.dailyRules.toReversed(),
    }, horizon);
    assert.deepEqual(scopes.map(s => s.instrument), INSTRUMENTS);
    assert.equal(rows.length, 15);
    for (const [column, scope] of scopes.entries()) {
      const cells = rows.map(r => r.cells[column]);
      assert.ok(cells.every((c, index) => c.instrument === scope.instrument && c.reading.id === rows[index].id));
      assert.equal(cells.filter(c => c.reading.stage === "voting").length, scope.view.voting);
      assert.equal(cells.filter(c => c.readiness === "dated").length, scope.dated);
      assert.equal(cells.filter(c => c.readiness !== "unused").length, scope.tests.length);
      for (const c of cells) {
        assert.equal(c.reading, roadmap.views.find(v => v.instrument === c.instrument &&
          v.horizon === horizon)!.families.find(f => f.id === c.reading.id));
        assert.equal(c.test, horizon === "daily" ? roadmap.dailyRules.find(r =>
          r.family === c.reading.id && r.scope === c.instrument && !["voting", "retired"].includes(r.state)) : undefined);
      }
    }
  }
  const closed = compareFamilies({
    views: roadmap.views,
    dailyRules: roadmap.dailyRules.map((r, i) => ({ ...r, state: i % 2 ? "voting" : "retired" })),
  }, "daily");
  assert.ok(closed.scopes.every(s => !s.tests.length && !s.dated));
  assert.ok(closed.rows.every(r => r.cells.every(c => c.readiness === "unused")));
  assert.equal(roadmap.models.length, 15);
  const days=roadmap.sessions.filter(r=>r.horizon==="daily");
  const five=days.filter(r=>r.funds.every(f=>f.state==="eligible" && f.selected===r.finalEdition));
  assert.equal(five.length,roadmap.completeDays);
  for(const row of roadmap.sessions){
    assert.deepEqual(row.funds.map(f=>f.instrument),["SPY","QQQ","IWM","DIA","TLT"]);
    assert.ok(row.entry<=row.exit);
    const issued=snapshots.find(s=>s.id===row.finalEdition);
    assert.equal(row.issuedAt,issued!.issuedAt);
  }
  for(const model of roadmap.models){
    const rows=roadmap.sessions.filter(r=>r.horizon===model.horizon);
    const chosen=rows.map(r=>r.funds.find(f=>f.instrument===model.instrument)!);
    assert.equal(chosen.filter(r=>r.selected).length,model.distinct);
    assert.equal(chosen.filter(r=>r.state==="eligible").length,model.permitted);
  }
  assert.equal(roadmap.models.reduce((n,m)=>n+m.current,0),product.selected);
  assert.equal(roadmap.models.reduce((n,m)=>n+m.confirmed,0),product.settledRecords);
  assert.equal(roadmap.models.reduce((n,m)=>n+m.elapsed,0),product.due+product.settledRecords);
  assert.ok(roadmap.models.every(m=>m.permitted>=m.samples && m.permitted<=m.current &&
    m.current<=m.distinct && m.distinct<=m.confirmed && m.fullPriceCount<=m.currentIfComplete &&
    m.currentIfComplete<=m.distinctIfComplete && m.distinctIfComplete<=m.elapsed));
  assert.equal(roadmap.studies.length,11);
  const proposed=roadmap.dailyRules;
  assert.ok(proposed.filter(r=>r.scope==="MARKET").length>=11);
  assert.equal(new Set(proposed.map(r=>r.family+"/"+r.scope)).size,proposed.length);
  assert.ok(proposed.every(c=>c.scope!=="MARKET" || c.comparisons.join()==="SPY,QQQ,IWM,DIA"));
  assert.doesNotMatch(JSON.stringify(proposed),/\.consensus|registeredAt|sourceSeal|proofSha|authorCount|private-labels/);
  assert.equal(roadmap.studyScope.length,30);
  const covered=(family:string)=>roadmap.studyScope.filter(r=>r.family===family).map(r=>r.instrument).sort();
  assert.deepEqual(covered("options"),["DIA","IWM","QQQ","SPY","TLT"]);
  assert.deepEqual(covered("events"),["SPY","TLT"]);
  assert.deepEqual(covered("social"),[]);
  for (const r of roadmap.studyScope) {
    assert.deepEqual(Object.keys(r).sort(),["family","horizon","instrument"]);
    assert.ok(roadmap.studies.includes(r.family));
    assert.equal(r.horizon,"daily");
  }
  assert.ok(roadmap.studies.every(f=>roadmap.views[0].families.some(r=>r.id===f)));
  assert.equal(roadmap.models.filter(m => m.active).length, product.activeModels);
  assert.equal(roadmap.dates.at(-1)?.id, current.id);
  const previous = snapshots.filter(s => s.engineVersion === current.engineVersion && s.issuedAt < current.issuedAt).at(-1);
  assert.equal(roadmap.previous?.id, previous?.id);
  if (previous) {
    const latest = roadmap.views[0];
    const prior = previous.consensus!.find(v => v.instrument === latest.instrument && v.horizon === latest.horizon)!;
    for (const f of latest.families)
      assert.equal(f.before, familyStage(prior.families.find(r => r.id === f.id)!));
  }
  const outage = { ...current, signals: [] };
  const integrated = { ...current, signals: [{...current.signals[0], id: "mh-session-regular-SPY"}] };
  assert.equal(issuedSessionCheck(outage, [outage]), null);
  assert.ok(issuedSessionCheck(outage, [integrated,outage])!.funds.every(r => !r.regular && !r.premarket));
  assert.equal(roadmap.targets, roadmap.settled + roadmap.due + roadmap.awaiting + roadmap.calendarMissing);
  for (const view of roadmap.views) {
    const frozen = current.consensus!.find(v => v.instrument === view.instrument && v.horizon === view.horizon)!;
    assert.equal(view.families.length, 15);
    assert.equal(view.voting, frozen.bullish + frozen.bearish + frozen.neutral);
    assert.equal(view.abstain, frozen.abstain);
    assert.equal(view.coverage, frozen.coverage);
    for (const family of view.families) {
      const row = frozen.families.find(f => f.id === family.id)!;
      assert.equal(family.score, row.score);
      assert.equal(family.stage, familyStage(row));
      assert.equal(family.stages.at(-1), family.stage);
      assert.equal(family.stages.length, roadmap.dates.length);
      assert.equal(family.contributors.length > 0, row.score !== null);
    }
  }
  assert.ok(roadmap.inputs.every(s => (!s.url || s.url.startsWith("https://")) && !("series" in s) && !("metrics" in s)));
  await assert.rejects(productRoadmap(root, current, snapshots, inputs, views, { ...product, unaccounted: 1 }));
  await assert.rejects(productRoadmap(root, current, snapshots, inputs.slice(1), views, product));
  const changed = structuredClone(views);
  changed[0].families[0].available++;
  await assert.rejects(productRoadmap(root, current, snapshots, inputs, changed, product));
});
