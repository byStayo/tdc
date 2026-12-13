import test from "node:test";
import assert from "node:assert/strict";
import { editorialPreparationMode } from "../lib/editorial-preparation-mode.ts";

test("weekday capture keeps public newsletters and Stocktwits separate from the account digest", () => {
  assert.deepEqual(editorialPreparationMode(["--weekday"]), { following: false, weekday: true, freePriceAccount: true });
  assert.deepEqual(editorialPreparationMode(["--public-only"]), { following: false, weekday: false, freePriceAccount: false });
  assert.deepEqual(editorialPreparationMode([]), { following: true, weekday: false, freePriceAccount: true });
  for (const args of [["--weekday", "--public-only"], ["--paid"]])
    assert.throws(() => editorialPreparationMode(args), /Usage/);
});
