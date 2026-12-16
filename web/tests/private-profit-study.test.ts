import {strict as assert} from "node:assert";
import {test} from "node:test";
import {mkdtemp,mkdir,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {checkProfitErrors,profitCheck,renderProfitCheck} from "../lib/consensus/private-profit-study.ts";

const sample={quarter:"2026Q3",survey:{forecasters:12,usdBillions:"580.3734",released:"2026-08-14"},
  priorQuarterControlUsdBillions:"569.19",controlVintage:"2026-10-29"};
const release={target:"2026Q3",status:"first_release_reconciled",actualUsdBillions:"570.193",
  actualAvailableOnHostAt:"2026-11-26T17:00:00.000Z",publicAt:"2026-11-25T13:30:00Z",
  surveyMissUsdBillions:"-10.1804",priorQuarterMissUsdBillions:"1.003",reductionInAbsoluteErrorUsdBillions:"-9.1774"};

test("private earnings comparison rechecks two signed differences and absolute errors in exact units",()=>{
  const check=checkProfitErrors(sample,release);
  assert.deepEqual(check,{respondents:12,surveyMiss:-10.1804,controlMiss:1.003,change:-9.1774});
  const html=renderProfitCheck({...check,forecast:sample.survey.released,vintage:sample.controlVintage,
    witnessed:"2026-11-24T13:00:00Z",released:release.publicAt,verified:release.actualAvailableOnHostAt});
  assert.match(html,/prior quarter was closer/);
  assert.match(html,/10\.18 billion too high/);
  assert.match(html,/1\.00 billion too low/);
  assert.match(html,/Nov 25,? (?:at )?8:30/);
  assert.match(html,/Nov 26,? (?:at )?12:00/);
  assert.match(html,/no ETF outcomes or votes/);
  assert.doesNotMatch(html,/580\.37|569\.19|570\.19|[a-f0-9]{64}|href=|src=/);
});

test("other quarters, backfills, rounded inputs and reversed signs cannot be presented as the first release",()=>{
  for(const mutation of [{target:"2026Q2"},{status:"retrospective_original"},{actualUsdBillions:"570.19301"},
    {surveyMissUsdBillions:"-10.1803"},{priorQuarterMissUsdBillions:"-1.003"},{reductionInAbsoluteErrorUsdBillions:"9.1774"}]){
    assert.throws(()=>checkProfitErrors(sample,{...release,...mutation}));
  }
  assert.throws(()=>checkProfitErrors({...sample,survey:{...sample.survey,forecasters:1}},release));
});

test("an unenrolled host shows nothing and broken originals withhold only this comparison",async()=>{
  const root=await mkdtemp(join(tmpdir(),"dc-profits-check-"));
  try {
    const at="2026-12-12T12:55:00.000Z", dir=join(root,".consensus/private-spf-profit-witness");
    assert.equal(renderProfitCheck(await profitCheck(root,at)),"");
    await mkdir(dir,{recursive:true,mode:0o700});
    assert.equal(await profitCheck(root,at),"review");
    await writeFile(join(dir,"prerelease.json"),JSON.stringify({baselines:{prospective:sample}}),{mode:0o600});
    const output=renderProfitCheck(await profitCheck(root,at));
    assert.match(output,/withheld/);
    assert.doesNotMatch(output,/580|12 forecasters/);
  } finally {await rm(root,{recursive:true,force:true});}
});
