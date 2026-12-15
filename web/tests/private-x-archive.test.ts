import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readXArchive, renderXArchive } from "../lib/consensus/private-x-archive.ts";

test("a missing, partial or unverified historical database produces no coverage estimate",async()=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-x-audit-"));
  try {
    const asOf="2026-12-15T11:00:00.000Z";
    assert.equal(await readXArchive(root,asOf),null);
    const dir=join(root,".consensus/private-research/x-overlap-v1");
    await mkdir(dir,{recursive:true,mode:0o700});
    assert.equal(await readXArchive(root,asOf),"review");
    await writeFile(join(dir,"verification.json"),JSON.stringify({
      plan:"no",database:"missing",checkedAt:asOf,report:{uniquePosts:34567}
    }),{mode:0o600});
    assert.equal(await readXArchive(root,asOf),"review");
    const html=renderXArchive(await readXArchive(root,asOf));
    assert.match(html,/Recheck/);
    assert.doesNotMatch(html,/34567|34,567|posts<\/strong>/);
    assert.equal(renderXArchive(null),"");
  } finally {await rm(root,{recursive:true,force:true});}
});

test("all five tag counts are distinguished from the union, without borrowing a direction",()=>{
  const html=renderXArchive({eligibleDays:20,withAllQueries:16,fundMentions:{SPY:7200,QQQ:3100,IWM:2600,DIA:980,TLT:1020},
    summedMentions:14900,uniquePosts:12500,originals:10001,multipleFundPosts:2000,excessMentions:2400});
  for(const needle of ["14,900 fund mentions","12,500 distinct posts","10,500","10,001","2,400","16 of the 20",
                       "CC BY 4.0","TwitterAPI.io","cannot identify sentiment","daily totals only"])
    assert.ok(html.includes(needle),needle);
  assert.match(html,/width:16\.00%/);
  assert.equal((html.match(/scope="row"/g)||[]).length,5);
  assert.doesNotMatch(html,/<script|<iframe|\.sqlite|tweet_id|[.]consensus|<img/i);
});
