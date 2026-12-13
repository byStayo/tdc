import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { holdingTargets } from "../lib/consensus/issuer-analyst.ts";
import { directionalPanel, panelBalance } from "../lib/consensus/directional-panel.ts";
import { INSTRUMENTS, type Snapshot } from "../lib/consensus/types.ts";

const archive = readFileSync(new URL("../public/consensus/2026-12-13T00-14-03-125Z.json", import.meta.url), "utf8");
const issue = (): Snapshot => JSON.parse(archive);

test("a verified edition reproduces all 15 families and keeps observations separate from published rules", () => {
  const s = issue();
  const rows = directionalPanel(s,"MARKET");
  assert.deepEqual(panelBalance(rows), { positive:2, negative:6, neutral:6, measured:14, pending:1, net:-4 });
  assert.deepEqual(rows.filter(r => r.kind === "issued").map(r => r.id), ["liquidity","rates","fx"]);
  assert.deepEqual(rows.filter(r => r.score === 1).map(r => r.id), ["premarket","earnings"]);
  assert.deepEqual(rows.filter(r => r.score === -1).map(r => r.id), ["retail","analysts","news","rates","international","capital"]);
  assert.deepEqual(INSTRUMENTS.map(i => panelBalance(directionalPanel(s, i)).measured), [14,11,11,10,10,6]);
  for (const i of INSTRUMENTS) {
    const panel = directionalPanel(s,i);
    assert.equal(panel.find(r => r.id === "social")?.score,null);
    for (const row of panel) {
      assert.equal(row.score !== null,row.sources.length > 0);
      for (const ref of row.sources) {
        assert.ok(ref.url.startsWith("https://") && ref.attribution && Date.parse(ref.observed) <= Date.parse(s.cutoff));
        if (!ref.id.startsWith("opra-")) assert.ok(s.signals.some(signal => signal.id === ref.id && signal.instruments.includes(i)));
      }
    }
  }
  assert.deepEqual(s,issue());
  assert.throws(() => panelBalance(rows.map(r => r.id === "social" ? { ...r, score: 0 as const } : r)));
  assert.throws(() => panelBalance([...rows.slice(1), rows[1]]));
});

test("a missing weekly report, an expired observation or a post-cutoff revision cannot quietly become neutral", () => {
  const s = issue();
  const release = s.signals.find(r => r.id === "cftc-13874A-asset")!;
  s.signals = s.signals.filter(r => r !== release);
  s.signals.find(r => r.id === "nyfed-sce-stock-outlook")!.source.retrievedAt = s.issuedAt;
  s.signals.find(r => r.id === "gdelt-finance-news")!.status = "stale";
  const rows = directionalPanel(s,"MARKET");
  for (const id of ["institutions","retail","news"]) assert.equal(rows.find(r => r.id === id)?.score, null);
  assert.equal(rows.find(r => r.id === "technicals")?.score,0);
});

test("the comparison responds to measured flows and rejects duplicated inputs and unsupported engines", () => {
  const s = issue();
  const flow = s.signals.find(r => r.id === "etfiq-flow-MARKET")!;
  const metric = flow.metrics.find(m => m.label === "Net creations / redemptions")!;
  metric.value = -metric.value;
  assert.equal(directionalPanel(s,"MARKET").find(r => r.id === "capital")?.score,1);
  assert.throws(() => directionalPanel({ ...s, signals: [...s.signals,flow] },"MARKET"), /Duplicate/);
  assert.throws(() => directionalPanel({ ...s, engineVersion:"unknown" },"MARKET"), /Unsupported/);
});

test("a current options pair must still be usable at the selected entry open", () => {
  const s = issue();
  const options = (at?: string) => directionalPanel(s,"QQQ",at).find(r => r.id === "options");
  assert.equal(options()?.rule,"matched-options-volume");
  assert.equal(options("2026-12-14T14:30:00.000Z")?.rule,"matched-options-volume");
  assert.equal(options("2026-12-18T14:30:00.000Z")?.score,null);
  assert.throws(() => options(s.cutoff),/Unsupported/);
});

test("fund-specific target changes fill only a missing peer reading until the next opening",()=>{
  const s=issue();
  const observed="2026-12-11T14:30:00.000Z";
  const stamp={retrievedAt:s.cutoff,sha256:"a".repeat(64)};
  const sample=holdingTargets("IWM","2026-09-30",1.747,[3,1,0],observed,stamp);
  const fund=(scope:"DIA"|"IWM",entryAt?:string)=>directionalPanel(s,scope,entryAt).find(r=>r.id==="analysts")!;
  assert.equal(fund("IWM").kind,"pending");
  s.signals.push(sample);
  assert.equal(fund("IWM").rule,"sampled-target-breadth");
  assert.equal(fund("IWM","2026-12-14T14:30:00.000Z").score,1);
  assert.equal(fund("IWM","2026-12-15T14:30:00.000Z").score,null);
  assert.equal(fund("DIA").score,null);
  s.signals.push({...sample,id:"etf-analyst-range-iwm",series:[{date:"2026-12-12",value:-11}]});
  assert.equal(fund("IWM").rule,"holdings-ratings-range");
  assert.equal(fund("IWM").score,-1);
});
