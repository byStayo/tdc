import { strict as assert } from "node:assert";
import { test } from "node:test";
import { originalCheckFailure } from "../lib/consensus/daily-rule-board.ts";

test("distinguish an unavailable reader from an unverified original without including command text",()=>{
  for (const voting of [true,false]) {
    const note=(code:string)=>originalCheckFailure(Object.assign(Error("sensitive text"),{code}),voting);
    assert.match(note("ETIMEDOUT"),/timed out/);
    assert.match(note("EAGAIN"),/busy/);
    assert.match(note("ENOENT"),/missing/);
    assert.equal(note("UNKNOWN"),originalCheckFailure(null,voting));
    assert.match(note("UNKNOWN"),voting?/voting input/:/original delivery/);
    for(const code of ["ETIMEDOUT","EAGAIN","ENOENT","bogus"]) assert.doesNotMatch(note(code),/sensitive text/);
  }
});
