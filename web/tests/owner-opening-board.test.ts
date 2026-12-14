import assert from "node:assert/strict";
import test from "node:test";
import { assertWitnessedBoard } from "../lib/consensus/opening-delivery.ts";

const session = "2026-12-14";
const edition = "2026-12-14T13-27-52-107Z";
const observedAt = "2026-12-14T13:37:24.109Z";
const checkedAt = "2026-12-14T13:37:44.099Z";
const target = { edition, session, checkedAt };
const delivery = { target: session, proof: "confirmed" as const, observedAt };
const board = { edition, target: session, asOf: "2026-12-14T13:38:59.044Z", delivery };

test("a repeated opening check may retain the earlier same-morning witness", () => {
  assertWitnessedBoard(board, target);
  assertWitnessedBoard(board, { ...target, checkedAt: observedAt });
});

test("reject a pre-enrollment board or a different edition even if the date matches", () => {
  for (const mismatch of [{ asOf: observedAt }, { delivery: null }, { edition: "old" },
    { target: "2026-12-15" }, { delivery: { ...delivery, target: "2026-12-15" } },
    { delivery: { ...delivery, proof: "earlier" as const } }])
    assert.throws(() => assertWitnessedBoard({ ...board, ...mismatch }, target));
});

test("reject a prior evening, a missing receipt, a later witness or a public check after entry", () => {
  for (const t of [null, "", "2026-12-14T04:59:00.000Z", "2026-12-14T13:38:24.109Z", "2026-12-14T14:30:00.000Z"])
    assert.throws(() => assertWitnessedBoard({ ...board, delivery: { ...delivery, observedAt:t } }, target));
  const late = { ...board, asOf:"2026-12-14T14:30:00.000Z" };
  assert.throws(() => assertWitnessedBoard(late, { ...target, checkedAt: late.asOf }));
});
