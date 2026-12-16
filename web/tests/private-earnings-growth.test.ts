import { strict as assert } from "node:assert";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { growthCheck, renderGrowthCheck } from "../lib/consensus/private-earnings-growth.ts";

test("sales breadth displays paired hits and probability errors on shared dates",()=>{
  const funds = ["SPY","QQQ","IWM","DIA","TLT"].map((fund,i)=>({
    fund,correct:51+i,brier:0.250004,controls:[{correct:51,brier:0.250003}],
    start:"2005-01-03T13:00:00Z",end:"2005-06-01T12:00:00Z",counts:[301,100,100],replicate:false,ties:1,
  }));
  const html = renderGrowthCheck({quarters:20001,sessions:501,funds});
  assert.match(html,/265 correct calls out of 500/);
  assert.match(html,/alone gave 255/);
  assert.match(html,/0 of 5 funds/);
  assert.match(html,/20,001 company quarters/);
  assert.match(html,/TLT.*?51<br><small>0.250003.*?55<br><small>0.250004/);
  assert.match(html,/2005-01-03 to 2005-06-01/);
  assert.match(html,/no forward observations/);
  assert.equal(html.match(/scope="row"/g)?.length,5);
});

test("missing, changed and exposed earnings receipts never produce scores",async()=>{
  const root=await mkdtemp(join(tmpdir(),"dc-growth-check-"));
  try {
    const dir=join(root,".consensus/private-research/earnings-surprise-v1");
    await mkdir(dir,{recursive:true});
    assert.equal(renderGrowthCheck(await growthCheck(root)),"");
    for (const path of ["features","result"]) {
      await writeFile(join(dir,path+".json"),JSON.stringify({results:["FAKE"],promotion:true}),{mode:0o600});
      const output = renderGrowthCheck(await growthCheck(root));
      assert.match(output,/Check both/);
      assert.doesNotMatch(output,/FAKE|<table/);
    }
    const {chmod} = await import("node:fs/promises");
    await chmod(join(dir,"features.json"),0o644);
    await assert.rejects(growthCheck(root),/owner-only/);
  } finally { await rm(root,{recursive:true,force:true}); }
});
