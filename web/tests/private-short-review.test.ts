import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderShortReview, shortReview, type ShortReview } from "../lib/consensus/private-short-review.ts";

test("a missing study is silent, an edited manifest cannot supply files for the dashboard", async () => {
  const root = await mkdtemp(join(tmpdir(), "tdc-private-short-"));
  try {
    assert.equal(renderShortReview(await shortReview(root)), "");
    const dir = join(root, ".consensus/private-marketparquet-short-review");
    await mkdir(dir, { recursive: true });
    assert.equal(await shortReview(root), "review");
    await writeFile(join(dir, "originals.json"), JSON.stringify({"../unrelated": "test"}), { mode: 0o600 });
    assert.equal(await shortReview(root), "review");
    assert.doesNotMatch(renderShortReview(await shortReview(root)), /<table|1 pm|unrelated/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("the owner sees both files at each check, with ambiguous matches and no raw evidence", () => {
  const row = { listingClose: true, controls: {
    first: {matches: ["both", "later"] as ["both", "later"]},
    repeat: {matches: ["regular", "neither"] as ["regular", "neither"]},
  }, price: "private-price" };
  const report: ShortReview = {
    checks: {SPY:row, QQQ:row, DIA:row, TLT:row, IWM:row},
    missingListingOpens:["QQQ", "TLT", "<script>"], changed:3, originalWithin:2, repeatedWithin:3
  };
  const html = renderShortReview(report);
  assert.equal(html.match(/Both \/ 4 pm/g)?.length, 5);
  assert.equal(html.match(/1 pm \/ Neither/g)?.length, 5);
  assert.match(html, /QQQ and TLT opening records/);
  assert.match(html, /3 of 10 files changed/);
  assert.doesNotMatch(html, /<script>|private-price/);
});
