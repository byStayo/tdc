import { strict as assert } from "node:assert";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { preserveMarketParquetSample, readPinnedMarketParquetSample } from "../lib/consensus/marketparquet-sample-snapshots.ts";

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "tdc-sample-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const current = join(dir, "sample.json");
  const history = join(dir, "sample-history");
  const save = (extra: object) => writeFile(current, JSON.stringify({
    schemaVersion: 1, bars: [], distributions: [], ...extra,
  }, null, 2) + "\n", { mode: 0o600 });
  await save({});
  return { dir, current, history, save };
}

test("replaying the original sample after another day is collected reads the pinned bytes", async t => {
  const { dir, current, history, save } = await fixture(t);
  const bytes = await readFile(current);
  const pin = await preserveMarketParquetSample(dir);
  assert.equal(await preserveMarketParquetSample(dir), pin);
  assert.deepEqual(await readdir(history), [pin + ".json"]);
  assert.deepEqual(await readFile(join(history, pin + ".json")), bytes);
  await save({ bars: [{ session: "2026-12-11" }] });
  assert.deepEqual((await readPinnedMarketParquetSample(dir, [pin])).data.bars, []);
  await assert.rejects(readPinnedMarketParquetSample(dir, ["deadbeef".repeat(8)]), /Missing frozen/);
  const next = await preserveMarketParquetSample(dir);
  assert.notEqual(next, pin);
  assert.equal((await readPinnedMarketParquetSample(dir, [pin, next])).sha256, pin);
  await writeFile(join(history, pin + ".json"), await readFile(current));
  await assert.rejects(readPinnedMarketParquetSample(dir, [pin, next]), /differs/);
});

test("an existing snapshot cannot be replaced by a replay", async t => {
  const { dir, current, history, save } = await fixture(t);
  const pin = await preserveMarketParquetSample(dir);
  const previous = await readFile(current);
  await save({ bars: [42] });
  const path = join(history, pin + ".json");
  const other = await readFile(current);
  await writeFile(path, other);
  await writeFile(current, previous);
  await assert.rejects(preserveMarketParquetSample(dir), /changed/);
  assert.deepEqual(await readFile(path), other);
});

test("the private replay refuses licensed, non-private or redirected inputs", async t => {
  const { dir, current, history, save } = await fixture(t);
  await save({ licensedCapture: {} });
  await assert.rejects(preserveMarketParquetSample(dir), /private sample/);
  await save({});
  await chmod(current, 0o644);
  await assert.rejects(preserveMarketParquetSample(dir), /owner-only/);
  await chmod(current, 0o600);
  await mkdir(join(dir, "other"), { mode: 0o700 });
  await symlink(join(dir, "other"), history);
  await assert.rejects(preserveMarketParquetSample(dir), /owner-only/);
  await assert.rejects(readPinnedMarketParquetSample(dir, ["../other"]), /pins/);
});
