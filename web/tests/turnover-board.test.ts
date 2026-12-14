import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { durableJSON } from "../lib/publication-storage.ts";
import { digest } from "../lib/consensus/history.ts";
import { privateTurnoverStatus, renderTurnover } from "../lib/consensus/turnover-board.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";

test("a result needs the independently checked comparison and original reservation", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-comparison-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(renderTurnover(await privateTurnoverStatus(root)), "");
  const dir = join(root, ".consensus/private-option-turnover/v1");
  const simulated = { rows: ["changed"] };
  await durableJSON(join(dir, "comparison.json"), { reservation: digest(simulated), comparisons: [] });
  assert.equal(await privateTurnoverStatus(root), "review");
  await durableJSON(join(dir, "roster.json"), simulated);
  assert.equal(await privateTurnoverStatus(root), "review");
  assert.doesNotMatch(renderTurnover("review"), /Correct|<table|[0-9]\.[0-9]/);
});
test("market and fund denominators stay distinct and the bond has only a fund row", () => {
  const example = { active: 19, correct: 9, control: .26, combined: .255, trainingBase: .25, passed: false };
  const funds = RANGE_FUNDS.map(fund => ({ ...example, fund, scope: "fund" as const }));
  const market = funds.filter(r => r.fund !== "TLT").map(r => ({ ...r, scope: "market" as const, active: 18, correct: 10 }));
  const html = renderTurnover([...funds, ...market]);
  assert.match(html, /0 of 9 comparisons passed/);
  assert.match(html, /45 of 95 directional readings correct/);
  assert.match(html, /40 of 72 directional readings correct/);
  assert.equal((html.match(/scope="row"/g) ?? []).length, 9);
  assert.equal((html.match(/>TLT</g) ?? []).length, 1);
  assert.match(html, /25 test/);
  assert.doesNotMatch(html, /sha256|private-option|reservation|comparison\.json/);
});
