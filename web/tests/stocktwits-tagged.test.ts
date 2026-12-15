import assert from "node:assert/strict";
import test from "node:test";
import { nativeTagCounts, taggedCheck, taggedStart, validTaggedCheck } from "../lib/consensus/stocktwits-tagged.ts";
import type { LanguageCue } from "../lib/consensus/bluesky.ts";

const make = (n: number) => Array.from({length:n},(_,i)=>{
  const cue = (i%2 === 1 ? "upward" : "downward") as "upward"|"downward";
  return {author:100+i,id:900+i,at:1000+i,text:"test-"+i,tag:cue as typeof cue|null,cue:cue as LanguageCue};
});

test("native tags disclose only a complete independent group and never backfill text",()=>{
  const rows=make(13);
  for(const r of rows)r.cue="unclassified";
  rows[0].author=rows[1].author; // The later positive tag wins.
  rows[12].tag=null;
  const owners=new Map(rows.map(r=>[r.text,r.author]));
  owners.set(rows[2].text,-1);
  assert.deepEqual(nativeTagCounts(rows,owners),{upward:6,downward:4});
  assert.equal(taggedCheck("SPY",taggedStart,rows,owners,r=>r.cue).result?.agreement,null);
  rows[3].tag=null;
  assert.equal(nativeTagCounts(rows,owners),null);
});

test("self-tags, account, time and order never reach the text estimate",()=>{
  const rows=make(20);
  const owners=new Map(rows.map(r=>[r.text,r.author]));
  const accepted=taggedCheck("SPY",taggedStart,rows,owners,body=>{
    assert.deepEqual(Object.keys(body).sort(),["cue","text"]);
    return body.cue;
  });
  assert.deepEqual(accepted.result, {selected:20,agreement:{paired:20,matched:20,majority:10,groups:{
    upward:{paired:10,matched:10},downward:{paired:10,matched:10},
  }}});
  assert.ok(validTaggedCheck(accepted,"SPY",taggedStart,20,20));
  assert.ok(!validTaggedCheck(accepted,"QQQ",taggedStart,20,20));
  assert.ok(!validTaggedCheck(accepted,"SPY",taggedStart,19,19));
  assert.ok(!validTaggedCheck(accepted,"SPY",taggedStart,21,21));
  assert.ok(!validTaggedCheck(accepted,"SPY",taggedStart.replace("07","06"),20,20));
  assert.doesNotMatch(JSON.stringify(accepted),/"test-\d|author|cue|\bid\b/);
  rows.forEach(row=>row.tag=row.tag==="upward"?"downward":"upward");
  const flipped=taggedCheck("SPY",taggedStart,rows,owners,r=>r.cue);
  assert.equal(flipped.result?.agreement?.paired,20);
  assert.equal(flipped.result?.agreement?.matched,0);
  flipped.result!.agreement!.matched=1;
  assert.ok(!validTaggedCheck(flipped,"SPY",taggedStart,20,20));
});

test("choose by time and then ID before classification, even if this causes abstention",()=>{
  const rows=make(12);
  rows[0].author=rows[1].author;
  rows[0].at=rows[1].at;
  rows[1].cue="mixed";
  rows[2].author=rows[3].author;
  rows[2].at=rows[3].at+1;
  rows[2].tag=null;
  const owners=new Map(rows.map(r=>[r.text,r.author]));
  const checked:string[]=[];
  const score=taggedCheck("TLT",taggedStart,rows.reverse(),owners,r=>{checked.push(r.text);return r.cue;});
  assert.equal(score.result?.selected,10);
  assert.equal(score.result?.agreement,null);
  assert.ok(checked.includes("test-1") && checked.includes("test-3"));
  assert.ok(!checked.includes("test-0") && !checked.includes("test-2"));
  assert.ok(validTaggedCheck(score,"TLT",taggedStart,10,9));
  owners.set("test-11",-1);
  const suppressed=taggedCheck("TLT",taggedStart,rows,owners,r=>r.cue);
  assert.equal(suppressed.result,null);
  assert.ok(!validTaggedCheck(suppressed,"TLT",taggedStart,10,10));
});
