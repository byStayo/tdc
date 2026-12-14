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
      ()=>visit("issuers"),()=>visit("ETFs"),async ms=>{calls.push("delay "+ms);});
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

test("weekday gaps identify the affected feeds and never echo private errors",()=>{
  assert.equal(fundEvidenceWarning({status:"complete",analysts:4,news:5}),null);
  assert.equal(fundEvidenceWarning({status:"skipped_public_only"}),null);
  assert.match(fundEvidenceWarning({status:"access",analysts:0,news:5})!,/ratings\. Scheduled access/);
  assert.match(fundEvidenceWarning({status:"interrupted",analysts:4,news:3})!,/^Missing five-fund news\..*interrupted/);
  assert.match(fundEvidenceWarning({status:"access",invalid:1})!,/ratings and five-fund news\..*failed verification/);
  assert.doesNotMatch(fundEvidenceWarning({status:"sensitive response"})!,/sensitive/);
});
