import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { digest } from "../lib/consensus/history.ts";
import { studyReadiness } from "../lib/consensus/study-readiness.ts";
import { previewStudyInputs } from "../lib/consensus/study-input-preview.ts";

// A real weekend issue with Thursday flows. The comparison must wait for Friday
// counts and the morning witness. No private archive or label is copied.
const edition = "2026-12-13T00-14-03-125Z";
const now = "2026-12-13T01:30:00.000Z";
async function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
  const root = await mkdtemp(join(tmpdir(), "tdc-inputs-"));
  t.after(() => rm(root, { recursive:true, force:true }));
  const directory = join(root, "public/consensus");
  await mkdir(directory, {recursive: true});
  const name = edition + ".json";
  const bytes = await readFile(new URL("../public/consensus/" + name, import.meta.url));
  const snapshot = JSON.parse(bytes.toString());
  const entry = { id:edition, issuedAt:snapshot.issuedAt, engineVersion:snapshot.engineVersion, sha256:digest(snapshot) };
  await writeFile(join(directory, name), bytes);
  const index = join(directory, "index.json");
  await writeFile(index, JSON.stringify([entry]));
  const progress = await studyReadiness(root);
  return {root, index, entry, progress};
}

test("the preview cannot create a registration, public witness or enrollment", async t => {
  const {root, progress} = await fixture(t);
  const preview = await previewStudyInputs(root, progress, edition, now);
  assert.equal(preview.session, "2026-12-14");
  assert.equal(preview.matched, 0);
  assert.equal(preview.rows.length, 26);
  assert.ok(preview.rows.every(row => row.state === "review"));
  assert.deepEqual(await readdir(root), ["public"]);
});

test("the source check isolates missing proofs, Friday flow gaps and the Monday analyst calendar", async t => {
  const {root, progress} = await fixture(t);
  for (const r of progress.rows) {
    r.registeredAt = "2026-11-25T12:00:00.000Z";
    r.stage = "collecting_train";
  }
  const preview = await previewStudyInputs(root, progress, edition, now);
  assert.equal(preview.rows.filter(r => r.family === "capital" && r.state === "missing").length, 5);
  assert.equal(preview.rows.find(r => r.family === "analysts")?.state, "calendar");
  assert.match(preview.rows.find(r => r.family === "events" && r.instrument === "SPY")!.detail, /CPI contract/);
  assert.ok(preview.rows.filter(r => r.family === "technicals").every(r => r.state === "review"));
  assert.ok(!JSON.stringify(preview).includes(root));
  assert.ok(preview.rows.every(r => Object.keys(r).sort().join() === "detail,family,instrument,state"));
  assert.deepEqual(await readdir(root), ["public"]);
  t.mock.timers.setTime(Date.parse("2026-12-14T14:30:00.000Z"));
  const expired = await previewStudyInputs(root, progress, edition, new Date().toISOString());
  assert.ok(expired.rows.every(r => r.state === "missing" && r.detail.includes("passed")));
});

test("a mismatched issue, future clock or invalid edition cannot preview inputs", async t => {
  const {root, index, entry, progress} = await fixture(t);
  await assert.rejects(previewStudyInputs(root, progress, edition, "2026-12-13T01:30:01.000Z"), /clock/);
  await assert.rejects(previewStudyInputs(root, progress, "../" + edition, now), /edition/);
  await writeFile(index, JSON.stringify([{...entry, sha256:"0".repeat(64)}]));
  await assert.rejects(previewStudyInputs(root, progress, edition, now), /verified current archive/);
});
