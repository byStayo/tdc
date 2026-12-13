import test from "node:test";
import assert from "node:assert/strict";
import { editorialPreparationMode } from "../lib/editorial-preparation-mode.ts";

test("weekday capture uses only the public Stocktwits stream alongside the free price account", () => {
  assert.deepEqual(editorialPreparationMode(["--weekday"]), { following: false, stocktwitsOnly: true, freePriceAccount: true });
  assert.deepEqual(editorialPreparationMode(["--public-only"]), { following: false, stocktwitsOnly: false, freePriceAccount: false });
  assert.deepEqual(editorialPreparationMode([]), { following: true, stocktwitsOnly: false, freePriceAccount: true });
  for (const args of [["--weekday", "--public-only"], ["--paid"]])
    assert.throws(() => editorialPreparationMode(args), /Usage/);
});
