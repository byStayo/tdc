import assert from "node:assert/strict";
import test from "node:test";
import { verifiedBankRows } from "../lib/consensus/sec-contract-closes.ts";
import { renderContracts } from "../lib/consensus/private-study-board.ts";

const rows = ["2026-11-24", "2026-12-02", "2026-12-07", "2026-12-10"].map((session,i) =>
  ({session,contracts:i?1:2,executionAgrees:true,regularWithin15bp:i!==3}));
test("only the reviewed strike dates and public control flags pass through", ()=>{
  const result=verifiedBankRows(rows);
  assert.match(renderContracts(result),/Dec 10<\/th>\s*<td>1<\/td><td>Exact<\/td><td>Check/);
  assert.doesNotMatch(renderContracts(result),/[$]/);
  assert.match(renderContracts("review"),/Recheck/);
  assert.equal(renderContracts(null),"");
  for (const mutation of [
    rows.slice(0,-1),[...rows].reverse(),null,
    ...[{price:99}, {session:"2026-11-27"}, {contracts:1}, {executionAgrees:1}].map(bad =>
      [{...rows[0],...bad}, ...rows.slice(1)])
  ]) assert.throws(()=>verifiedBankRows(mutation));
});
