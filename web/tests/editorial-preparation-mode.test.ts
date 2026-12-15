import test from "node:test";
import assert from "node:assert/strict";
import { editorialPreparationMode, fundEvidenceWarning } from "../lib/editorial-preparation-mode.ts";

test("weekday capture keeps public newsletters and Stocktwits separate from the account digest", () => {
  assert.deepEqual(editorialPreparationMode(["--weekday"]), { following: false, weekday: true, freePriceAccount: true });
  assert.deepEqual(editorialPreparationMode(["--public-only"]), { following: false, weekday: false, freePriceAccount: false });
  assert.deepEqual(editorialPreparationMode([]), { following: true, weekday: false, freePriceAccount: true });
  for (const args of [["--weekday", "--public-only"], ["--paid"]])
    assert.throws(() => editorialPreparationMode(args), /Usage/);
});

import { prepareAnalystSources } from "../lib/editorial-preparation-mode.ts";

test("weekday analyst visits are ordered, retain the other delivery on failure and skip both in public-only mode",async()=>{
  for (const failure of ["none","issuers","ETFs"]) {
    const calls:string[]=[];
    const visit=async(name:string)=>{
      calls.push(name);
      if (failure===name)throw Error("interrupted");
      return {status:name};
    };
    const start=(args:string[])=>prepareAnalystSources(editorialPreparationMode(args),
      ()=>visit("issuers"),()=>visit("ETFs"),async ms=>{calls.push("delay "+ms);},"2026-12-15T12:48:00.000Z");
    const skipped=await start(["--public-only"]);
    assert.equal(skipped.fundComparisons.status,"skipped_public_only");
    assert.equal(skipped.issuerAnalysts.status,"skipped_public_only");
    assert.deepEqual(calls,[]);
    const result=start(["--weekday"]);
    assert.deepEqual(calls,["issuers"]);
    const done=await result;
    assert.deepEqual(calls,["issuers","delay 2600","ETFs"]);
    assert.equal(done.issuerAnalysts.status, failure==="issuers"?"issuer_analysts_unavailable":"issuers");
    assert.equal(done.fundComparisons.status, failure==="ETFs"?"etf_evidence_unavailable":"ETFs");
  }
});

test("skip only the weekday analyst visits that would expire on a reviewed New York closure",async()=>{
  for (const [day,skip] of [
    ["2026-12-24T12:48:00.000Z",false], // early close
    ["2026-12-25T12:48:00.000Z",true],
    ["2026-12-26T01:00:00.000Z",true],
    ["2026-12-28T12:48:00.000Z",false],
    ["2027-01-18T12:48:00.000Z",true],
    ["2028-07-03T12:48:00.000Z",false], // unreviewed hours are not a holiday
  ] as const) {
    for(const args of [["--weekday"],[]]){
      const calls:string[]=[];
      const visit=async (status:string)=>{calls.push(status);return {status};};
      const report=await prepareAnalystSources(editorialPreparationMode(args),
        ()=>visit("issuer"),()=>visit("fund"),async()=>{calls.push("pause");},day);
      const closed=skip && args.length>0;
      assert.deepEqual(calls,closed?[]:["issuer","pause","fund"],day);
      if(closed){
        assert.equal(report.issuerAnalysts.status,"skipped_market_closed");
        assert.equal(report.fundComparisons.status,"skipped_market_closed");
        assert.equal(fundEvidenceWarning(report.fundComparisons),null);
      }
    }
  }
});

test("weekday gaps identify the affected feeds and never echo private errors",()=>{
  assert.equal(fundEvidenceWarning({status:"complete",analysts:4,news:5}),null);
  assert.equal(fundEvidenceWarning({status:"skipped_public_only"}),null);
  assert.match(fundEvidenceWarning({status:"access",analysts:0,news:5})!,/ratings\. Scheduled access/);
  assert.match(fundEvidenceWarning({status:"interrupted",analysts:4,news:3})!,/^Missing five-fund news\..*interrupted/);
  assert.match(fundEvidenceWarning({status:"access",invalid:1})!,/ratings and five-fund news\..*failed verification/);
  const sparse=fundEvidenceWarning({status:"sparse_news",analysts:4,news:3,gaps:[
    {fund:"DIA",stories:7,sites:2,dates:3,latest:true},{fund:"IWM",stories:0,sites:0,dates:0,latest:false}]});
  assert.match(sparse!,/DIA .*2\/3 publishers.*IWM .*0\/6 stories.*missing latest day/);
  assert.doesNotMatch(sparse!,/access|key/i);
  assert.match(fundEvidenceWarning({status:"calendar"})!,/calendar/);
  assert.doesNotMatch(fundEvidenceWarning({status:"sensitive response"})!,/sensitive/);
});
