import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, mkdir, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {holderCheck, renderHolderCheck} from "../lib/consensus/private-holder-review.ts";

test("the board withholds missing or unreviewed weekly holder results", async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdcc-owner-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal(renderHolderCheck(await holderCheck(root)),"");
  const dir=join(root,".consensus/private-research/tdcc-weekly-v1");
  await mkdir(dir,{recursive:true,mode:0o700});
  await writeFile(join(dir,"comparison.json"),JSON.stringify({results:[{fund:"invented",hits:999}]}),{mode:0o600});
  const value=await holderCheck(root);
  assert.equal(value,"review");
  assert.match(renderHolderCheck(value),/Recheck the weekly ownership/);
  assert.doesNotMatch(renderHolderCheck(value),/invented|999|<table/);
});
