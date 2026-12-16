import {strict as assert} from "node:assert";
import test from "node:test";
import {openingRow, type OpeningEntry} from "../lib/consensus/opening-history.ts";
import {requestedTrialCloses, trialPriceImpact} from "../lib/consensus/trial-price-impact.ts";

import {renderTrialPrices} from "../lib/consensus/private-study-board.ts";

const previous="2026-12-14", day="2026-12-15", old="2026-11-27";
const registered="2026-12-13T14:00:00.000Z", now=day+"T21:01:00.000Z";
const entry:OpeningEntry={scope:"MARKET",fund:"IWM",family:"international",status:"witnessed"};
const fund:OpeningEntry={...entry,scope:"IWM"};
const extra:OpeningEntry={...fund,family:"analysts"};
function date(session:string,entries:OpeningEntry[],settled=false) {
  return openingRow(session,now,session+"T13-00-00-000Z",
    {proof:"confirmed",observedAt:session+"T13:05:01.000Z"},settled?["IWM"]:[],entries);
}
const first={symbol:"IWM",from:previous,through:previous,horizon:"daily",editions:9,missing:[previous]} as const;
const second={...first,from:day,through:day,editions:1,missing:null};
const windows=[{...first,from:old,through:old,editions:51,missing:[old]},
  {...first,missing:[previous]},second,{...first,horizon:"weekly" as const,from:old,editions:8,missing:[old]}];
test("one price per ETF and session, distinct scopes retained, no extra credit for archive copies or weekly overlap",()=>{
  const want=requestedTrialCloses(windows,registered,now);
  assert.deepEqual([...want],[previous,day]);
  const impact=trialPriceImpact(windows,want,[date(day,[fund]),date(previous,[extra,entry,fund])]);
  assert.deepEqual([impact.records.length,impact.comparisons,impact.editions,impact.market,impact.families],[2,4,10,1,2]);
  assert.deepEqual(impact.records[0],{session:previous,fund:"IWM",editions:9,
    market:["international"],direct:["analysts","international"]});
  assert.equal(impact.records[1].session,day);
  const html=renderTrialPrices(impact);
  assert.match(html,/2 ETF sessions.*4 comparisons/);
  assert.match(html,/Across the market · 1/);
  assert.match(html,/This ETF · 2/);
  assert.match(html,/9 archived daily forecasts/);
  assert.doesNotMatch(html,/sha256|labels|price=|href=|<script/);
  assert.match(renderTrialPrices("review"),/Check the issue/);
  assert.doesNotMatch(JSON.stringify(impact),/observedAt|score|snapshot|label|openAt|capturedAt|sha256/);
});
test("only a closed, witnessed and unsettled final edition may add work",()=>{
  const wanted=requestedTrialCloses(windows,registered,now);
  assert.deepEqual([...requestedTrialCloses(windows,registered,day+"T21:00:00.000Z")],[previous]);
  assert.deepEqual([...requestedTrialCloses(windows,previous+"T14:30:00.000Z",now)],[day]);
  const noIssue=openingRow(previous,now,null,{proof:"missing",observedAt:null},[],[]);
  const result=trialPriceImpact(windows,wanted,[date(day,[fund],true),noIssue]);
  assert.deepEqual(result,{records:[],comparisons:0,market:0,families:0,editions:0});
});
test("a damaged, duplicate or incomplete date never becomes a zero or a partial total",()=>{
  const want=requestedTrialCloses(windows,registered,now);
  const row=date(previous,[entry]);
  for(const h of [[row],[row,row,date(day,[])],[row,{session:day,proof:"review" as const}],
    [row,date(day,[{...entry,fund:"QQQ"}])]]) assert.throws(()=>trialPriceImpact(windows,want,h));
  assert.throws(()=>trialPriceImpact(windows,want,"review"));
  assert.throws(()=>requestedTrialCloses([...windows,second],registered,now));
  assert.throws(()=>requestedTrialCloses([{...second,through:previous}],registered,now));
});
test("exclude approvals in progress and count ties deterministically across funds",()=>{
  const spy={...second,symbol:"SPY" as const};
  const pool=[...windows,spy], want=requestedTrialCloses(pool,registered,now);
  const pending=date(previous,[{...fund,status:"settling"}]);
  const rows=[pending,date(day,[extra,{...entry,fund:"SPY"}])];
  const result=trialPriceImpact(pool,want,rows);
  assert.deepEqual(result.records.map(r=>r.fund),["SPY","IWM"]);
  assert.deepEqual(result,trialPriceImpact(pool.toReversed(),want,rows.toReversed()));
});
