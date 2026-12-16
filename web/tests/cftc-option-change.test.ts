import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {expiryForOptionPair,changeFromOptions} from "../lib/consensus/cftc-option-change.ts";
import {INSTRUMENTS,type Instrument,type Snapshot} from "../lib/consensus/types.ts";
import {validateFuturesAccounts} from "../lib/consensus/futures-evidence.ts";
import {validateOptionPrints} from "../lib/consensus/option-interest-proof.ts";

const weekly=():Snapshot=>JSON.parse(readFileSync(new URL("../public/consensus/2026-12-15T12-53-18-971Z.json",import.meta.url),"utf8"));
const now="2026-12-15T18:35:00.000Z",entry="2026-12-16T14:30:00.000Z";
function issue(){
  const s=weekly();
  s.cutoff=now;s.issuedAt=now;
  // Isolate the existing CFTC fields and votes. Simulate a failed daily options feed.
  delete s.tltChartCurrency;
  s.signals=s.signals.filter(x=>x.family==="institutions"||x.family==="rates"||x.family==="liquidity"||x.family==="fx");
  return s;
}
const view=(s:Snapshot,f:Instrument,at?:string)=>directionalPanel(s,f,at).find(x=>x.id==="options")!;
const field=(s:Snapshot,id="124603")=>s.signals.find(x=>x.id==="tff-options-"+id)!;

test("reconstruct each leveraged options exposure from the issued account pairs",()=>{
  const s=issue();
  const frozen=JSON.stringify(s);
  validateFuturesAccounts(s.signals,s.cutoff);
  validateOptionPrints(s.signals,s.cutoff);
  for(const [i,f] of INSTRUMENTS.entries()){
    const p=view(s,f,entry);
    assert.equal(p.rule,"leveraged-futures-options");
    assert.equal(p.kind,"observed");
    assert.equal(p.score,[-1,-1,1,-1,-1,1][i],f);
    assert.equal(p.sources.length,f==="MARKET"?8:2);
    assert.match(p.reason,/2026-12-08/);
    assert.match(p.reason,/futures/i);
    assert.doesNotMatch(p.sources.map(s=>s.id).join(","),/043602/);
  }
  assert.equal(changeFromOptions(s,"TLT",entry)?.delta,488);
  assert.equal(JSON.stringify(s),frozen);
});

test("an original issue, valid ETF method or damaged ETF measurement cannot be replaced",()=>{
  const old=weekly();
  for(const f of INSTRUMENTS)assert.notEqual(view(old,f).rule,"leveraged-futures-options");
  const past=issue();
  past.cutoff=old.cutoff;past.issuedAt=old.issuedAt;
  assert.equal(view(past,"SPY").score,null);
  const latest=issue();
  const profile=old.signals.find(r=>r.id==="etf-option-profile-spy")!;
  latest.signals.push(profile);
  assert.equal(view(latest,"SPY").rule,"relative-option-turnover");
  profile.series[0].value=91;
  assert.equal(view(latest,"SPY").score,null);
  assert.equal(view(issue(),"TLT","2026-12-16T20:30:00.000Z").score,null);
});

test("both clocks follow the first semiweekly publication and each subsequent expected release",()=>{
  const first="2026-12-11T20:30:10.527Z";
  assert.equal(expiryForOptionPair("2026-12-01","2026-12-08",first,"weekly"),"2026-12-16T20:30:00.000Z");
  assert.equal(expiryForOptionPair("2026-12-08","2026-12-14","2026-12-16T20:30:11.000Z","twice weekly"),"2026-12-18T20:30:00.000Z");
  assert.equal(expiryForOptionPair("2026-12-14","2026-12-16","2026-12-18T20:30:20.000Z","twice weekly"),"2026-12-23T20:30:00.000Z");
  assert.equal(expiryForOptionPair("2027-03-10","2027-03-15","2027-03-17T19:31:00.000Z","twice weekly"),"2027-03-19T19:30:00.000Z");
  assert.equal(expiryForOptionPair("2026-12-08","2026-12-14","2026-12-16T20:29:59.999Z","twice weekly"),null);
  assert.equal(expiryForOptionPair("2026-12-08","2026-12-14","2026-12-16T20:30:10.000Z","weekly"),null);
  assert.equal(expiryForOptionPair("2026-11-24","2026-12-01",first,"weekly"),null);
  assert.equal(expiryForOptionPair("2026-12-01","2026-12-08",first.replace("527","525"),"weekly"),null);
});

test("the market needs four aligned reports, a fund needs its own signed change and complete receipts",()=>{
  for(const edit of ["tiny","missing","pair","duplicate","reversed","badHash","cutoff","imbalance","total","code","release"]){
    const s=issue(),d=field(s);
    if(edit==="tiny"){
      const a=d.optionAccountPairs!.options;
      const shift=a.previous[2]-2-a.current[2];
      a.current[2]+=shift;a.current[0]-=shift;
    }
    if(edit==="pair")d.optionInterestReports![1].date="2026-12-07";
    if(edit==="missing")delete d.optionAccountPairs;
    if(edit==="reversed")d.series.reverse();
    if(edit==="duplicate")s.signals.push(structuredClone(d));
    if(edit==="badHash")d.source.sha256="c".repeat(64);
    if(edit==="cutoff")d.optionInterestReports![1].retrievedAt=entry;
    if(edit==="imbalance")d.optionAccountPairs!.options.current[3]+=11;
    if(edit==="total")d.series[1].value=1;
    if(edit==="code")d.instruments=["TLT"];
    if(edit==="release")s.signals.find(r=>r.id==="cftc-124603-leveraged")!.source.releasedAt=entry;
    assert.equal(changeFromOptions(s,"DIA"),null,edit);
    assert.equal(changeFromOptions(s,"MARKET"),null,edit);
  }
});
