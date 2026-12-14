import test from "node:test";
import assert from "node:assert/strict";
import { safeURL } from "../lib/consensus/public-source.ts";
import { exposures, hedgeReading } from "../lib/consensus/hedge-sources.ts";
import { contractTerms } from "../lib/consensus/cftc-account-pairs.ts";

const day = "2026-10-20";
const at = "2026-10-26T12:00:00.000Z";
const sample = (code: string, combined = false) => ({
  id:"261020"+code+(combined?"C":"F"), cftc_contract_market_code:code, report_date_as_yyyy_mm_dd:day+"T00:00:00.000",
  market_and_exchange_names:contractTerms(code)[0], contract_units:contractTerms(code)[1],
  open_interest_all:combined?"1100":"1000", asset_mgr_positions_long:"400", asset_mgr_positions_short:"100",
  lev_money_positions_long:combined?"140":"120", lev_money_positions_short:code==="1170E1"?"180":"80",
  futonly_or_combined:combined?"Combined":"FutOnly", ":created_at":"2026-10-23T19:30:00.000Z",
  ":updated_at":"2026-10-23T19:30:00.000Z",receivedAt:"2026-12-14T02:41:00.000Z",
});

test("a combined net position is compared to futures net at a common denominator",()=>{
  const source = new Map([sample("020601"), sample("020601",true), sample("1170E1")].map(raw=>{
    const row=hedgeReading(raw); return [row.id,row] as const;
  }));
  assert.deepEqual(exposures(source,day,"020601",at),[.3,.04,.02,-.06]);
  assert.throws(()=>exposures(source,day,"043602",at));
  assert.throws(()=>exposures(source,day,"020601","2026-10-23T19:30:00.000Z"));
  source.get(day+"/1170E1/FutOnly")!.updated=at;
  assert.throws(()=>exposures(source,day,"020601",at));
});

test("prelaunch source rejects later reports, mislabeled series, changed contract units and invalid counts",()=>{
  const src=sample("209742");
  for(const changes of [{":updated_at":"2026-10-20T08:00:00.000Z"},{id:"261020209742C"},
    {contract_units:"(OTHER)"},{lev_money_positions_short:"10.0"},{lev_money_positions_long:"1001"},
    {report_date_as_yyyy_mm_dd:"2026-11-03T00:00:00.000",id:"261103209742F"}])
    assert.throws(()=>hedgeReading({...src,...changes}));
});

test("only the ten frozen CFTC annual zip links are available to the research collector",()=>{
  const prefix = "https://www.cftc.gov/files/dea/history/";
  for (let y=2022;y<=2026;y++) for (const type of ["com","fut"]) {
    const url=prefix+type+"_fin_txt_"+y+".zip";
    assert.equal(safeURL(url),url);
  }
  for (const name of ["com_fin_txt_2027.zip","fin_com_2026.zip","../history/com_fin_txt_2024.zip",
    "fut_fin_txt_2026.zip?a","fut_fin_txt_2026.zip#"])
    assert.throws(()=>safeURL(prefix+name));
});
