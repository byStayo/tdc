import test from "node:test";
import assert from "node:assert/strict";
import { languageAudit, languageShape } from "../lib/consensus/language-audit.ts";

test("diagnostic uses only the newest post for each writer, with a separate whole-window check",()=>{
  const unknown=languageShape("$SPY Chart","SPY");
  const said=languageShape("$SPY will rally tomorrow!","SPY");
  const rows=Array.from({length:10},(_,i)=>["author-"+i,unknown] as const);
  const older=rows.map(([id])=>[id,said] as const);
  assert.equal(languageAudit([...rows.slice(0,9),...older.slice(0,9)]),null);
  const audit=languageAudit([...rows,...older,...older]);
  assert.equal(audit?.anyExplicit,10);
  assert.equal(audit?.latestExplicit,null);
  assert.equal(audit?.prospective,null);
  assert.deepEqual(audit?.features,[]);
  assert.doesNotMatch(JSON.stringify(audit),/author-|SPY|rally|Chart|tomorrow/);
});

test("each Boolean pattern independently requires ten distinct authors",()=>{
  const entries=Array.from({length:15},(_,i)=>[i,languageShape(
    i<9?"I think the Nasdaq 100 will rally?":"$QQQ going higher. https://test.invalid/bearish?tomorrow","QQQ")] as const);
  const audit=languageAudit(entries);
  assert.deepEqual(audit?.features,[{key:"movement",count:15}]);
  assert.equal(audit?.noDirectCashtag,null);
  assert.equal(audit?.prospective,null);
  const all=languageAudit([...entries,[15,entries[0][1]] as const])!;
  assert.equal(all.noDirectCashtag,10);
  assert.equal(all.prospective,10);
  assert.equal(all.latestExplicit,null);
  assert.equal(all.features.find(f=>f.key==="question")?.count,10);
});
