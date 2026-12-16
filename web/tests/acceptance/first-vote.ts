// Exercise the publisher's real dispatcher in a fresh Node process. No
// production files, decision receipts or test outcomes are written.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {fileURLToPath} from "node:url";
import {dailyRuleHashes} from "../../lib/consensus/daily-rule-protocol.ts";
import {HORIZONS,INSTRUMENTS,type Snapshot} from "../../lib/consensus/types.ts";

assert.equal(process.argv[1],fileURLToPath(import.meta.url));
const source=new URL("../../lib/consensus/daily-rule-releases.json",import.meta.url).href;
const release={version:"consensus-rules-3.1.0",previous:"consensus-rules-2.0.0",
  decidedAt:"2026-12-01T20:00:00.000Z",action:"approve",rule:"fund-session",scope:"QQQ",
  policySha256:dailyRuleHashes["fund-session"],reviewSha256:"a".repeat(64),authorizationSha256:"b".repeat(64)};
let injected=0;
const hook=registerHooks({load(url,context,next){
  if(url!==source)return next(url,context);
  injected++;
  return {shortCircuit:true,format:"json",source:JSON.stringify([release])};
}});
const {applyScoringPolicy}=await import("../../lib/consensus/scoring-policy.ts");
hook.deregister();
assert.equal(injected,1);
const {ENGINE_VERSION}=await import("../../lib/consensus/registry.ts");
const {asIssuedConsensus,freezeConsensus,versionedConsensus}=await import("../../lib/consensus/as-issued.ts");
const {validateSnapshot}=await import("../../lib/consensus/history.ts");
const load=async(id:string)=>JSON.parse(await readFile(new URL("../../public/consensus/"+id+".json",import.meta.url),"utf8")) as Snapshot;
const old=await load("2026-11-03T08-48-02-469Z");
assert.equal(ENGINE_VERSION,release.version);
assert.throws(()=>applyScoringPolicy(old),/premature/);
validateSnapshot(old,"archive");
const fixture=await load("2026-12-13T05-19-25-787Z");
const next=freezeConsensus(applyScoringPolicy({...fixture,consensus:undefined,forecasts:undefined}));
assert.equal(next.engineVersion,release.version);
validateSnapshot(next,"archive");
for(const scope of INSTRUMENTS)for(const horizon of HORIZONS){
  const current=asIssuedConsensus(next,scope,horizon);
  assert.deepEqual(versionedConsensus(next,scope,horizon),current);
  const prior=asIssuedConsensus(fixture,scope,horizon);
  if(scope==="QQQ" && horizon==="daily"){
    assert.equal(prior.families.find(f=>f.id==="technicals")?.score,null);
    const anchor=next.signals.find(s=>s.id==="mh-session-regular-QQQ")!;
    assert.equal(anchor.scores.daily,null);
    assert.equal(current.families.find(f=>f.id==="technicals")?.score,anchor.metrics[0].value);
    assert.equal(Math.round(15*(current.directionalCoverage!-prior.directionalCoverage!)),1);
  }else assert.deepEqual(current,prior);
}
assert.throws(()=>validateSnapshot(fixture,"archive"),/Superseded/);
console.log("synthetic first decision replayed across all 18 views");
